/**
 * Saved sign-ins (`playwright/.auth/*.json`) that stay usable for a run of any length.
 *
 * A saved sign-in holds one access token and one refresh token. The web app renews the
 * access token a minute before it expires, the API replaces the refresh token on every
 * renewal, and it revokes all of a user's sessions when a replaced refresh token is shown
 * again. So the first test that outlives the access token renews it, and every later test,
 * loading the same file, shows the replaced token and is signed out together with everyone
 * else. Platform access tokens last five minutes: a run with few workers reaches that point.
 *
 * `freshAuthState` signs in again before a file is old enough for any test to renew from it.
 */
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { addSessionRestoreInitScript, persistSessionStorage } from './auth-helpers';
import { LoginPage } from './pages/LoginPage';
import { E2E_USERS, SEED } from './seed-fixtures';

const webPort = process.env.E2E_WEB_PORT ?? '4201';
const ADMIN_URL = process.env.WEB_URL_ADMIN || `http://admin.localhost:${webPort}`;
const INSTITUTE_URL = process.env.WEB_URL_INSTITUTE || `http://localhost:${webPort}`;
const RESELLER_URL = process.env.WEB_URL_RESELLER || `http://reseller.localhost:${webPort}`;

const AUTH_DIR = path.join(__dirname, '../playwright/.auth');

// Access token lifetimes per scope: ACCESS_TTL_SECONDS in apps/api-gateway/src/auth/auth.service.ts.
const PLATFORM_TTL_MS = 5 * 60_000;
const RESELLER_TTL_MS = 10 * 60_000;
const INSTITUTE_TTL_MS = 15 * 60_000;
// The web app renews this long before the token expires (libs/frontend/auth, auth-context.tsx).
const RENEWAL_LEAD_MS = 60_000;
const MARGIN_MS = 15_000;

interface AuthStateSpec {
  baseURL: string;
  ttlMs: number;
  signIn: (login: LoginPage) => Promise<void>;
}

const AUTH_STATES = {
  admin: {
    baseURL: ADMIN_URL,
    ttlMs: PLATFORM_TTL_MS,
    signIn: (login) =>
      login.login(E2E_USERS.PLATFORM_ADMIN.username, E2E_USERS.PLATFORM_ADMIN.password),
  },
  reseller: {
    baseURL: RESELLER_URL,
    ttlMs: RESELLER_TTL_MS,
    signIn: (login) => login.login(E2E_USERS.RESELLER.username, E2E_USERS.RESELLER.password),
  },
  institute: {
    baseURL: INSTITUTE_URL,
    ttlMs: INSTITUTE_TTL_MS,
    signIn: async (login) => {
      await login.login(E2E_USERS.INSTITUTE_ADMIN.username, E2E_USERS.INSTITUTE_ADMIN.password);
      await login.selectInstitute(SEED.INSTITUTE_1.name);
    },
  },
  'institute-teacher': {
    baseURL: INSTITUTE_URL,
    ttlMs: INSTITUTE_TTL_MS,
    signIn: (login) => login.login(E2E_USERS.TEACHER.username, E2E_USERS.TEACHER.password),
  },
} satisfies Record<string, AuthStateSpec>;

export type AuthStateName = keyof typeof AUTH_STATES;

export function authStatePath(name: AuthStateName): string {
  return path.join(AUTH_DIR, `${name}.json`);
}

function nameOfPath(file: string): AuthStateName | undefined {
  const resolved = path.resolve(file);
  return (Object.keys(AUTH_STATES) as AuthStateName[]).find(
    (name) => authStatePath(name) === resolved,
  );
}

/** Signs in on `page` (a signed-out page of the right portal) and saves the sign-in. */
export async function signInAndSave(page: Page, name: AuthStateName): Promise<string> {
  const login = new LoginPage(page);
  await login.goto('/en/login');
  await AUTH_STATES[name].signIn(login);
  await login.expectRedirectToDashboard();
  // storageState keeps cookies and localStorage only; the tokens live in sessionStorage.
  await persistSessionStorage(page);
  const file = authStatePath(name);
  mkdirSync(AUTH_DIR, { recursive: true });
  // Another worker may read the file at any moment: write beside it, then swap.
  const pending = `${file}.${process.pid}.tmp`;
  await page.context().storageState({ path: pending });
  renameSync(pending, file);
  return file;
}

/**
 * The saved sign-in `name`, signed in again when a test with `testTimeoutMs` could still be
 * running at the moment the web app renews its token.
 */
export async function freshAuthState(
  browser: Browser,
  name: AuthStateName,
  testTimeoutMs: number,
): Promise<string> {
  const file = authStatePath(name);
  const { baseURL, ttlMs } = AUTH_STATES[name];
  const usableForMs = ttlMs - RENEWAL_LEAD_MS - testTimeoutMs - MARGIN_MS;
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < usableForMs) return file;

  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    return await signInAndSave(await context.newPage(), name);
  } finally {
    await context.close();
  }
}

/**
 * A context signed in as `name`, for a spec that needs one beside the test's own (a cleanup
 * hook, a second portal). It restores the tokens on every page load: without that the app
 * finds no session and sends the page to the login screen while the spec is still using it.
 */
export async function newSignedInContext(
  browser: Browser,
  name: AuthStateName,
  testTimeoutMs: number,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL: AUTH_STATES[name].baseURL,
    storageState: await freshAuthState(browser, name, testTimeoutMs),
  });
  await addSessionRestoreInitScript(context);
  return context;
}

/** `freshAuthState` for a `storageState` path; any other path is returned as it is. */
export async function freshAuthStateForPath(
  browser: Browser,
  file: string,
  testTimeoutMs: number,
): Promise<string> {
  const name = nameOfPath(file);
  return name ? freshAuthState(browser, name, testTimeoutMs) : file;
}
