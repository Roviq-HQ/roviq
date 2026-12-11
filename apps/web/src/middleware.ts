import { routing } from '@roviq/i18n';
import { NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import {
  buildContentSecurityPolicy,
  policyOriginsFromEnv,
} from './security/content-security-policy';

const SCOPES = ['admin', 'reseller', 'institute'] as const;
type Scope = (typeof SCOPES)[number];

/** Host names (lower case, no port) configured for the admin and reseller portals. */
export interface PortalHosts {
  admin: ReadonlySet<string>;
  reseller: ReadonlySet<string>;
}

/** Reads `ADMIN_PORTAL_HOSTS` and `RESELLER_PORTAL_HOSTS`: comma-separated host names. */
export function portalHostsFromEnv(env: {
  ADMIN_PORTAL_HOSTS?: string;
  RESELLER_PORTAL_HOSTS?: string;
}): PortalHosts {
  return { admin: hostList(env.ADMIN_PORTAL_HOSTS), reseller: hostList(env.RESELLER_PORTAL_HOSTS) };
}

/**
 * The portal a host serves. A portal with configured hosts is served on those hosts only; a
 * portal without them on hosts whose first label is its name (`admin.`, `reseller.`). Every
 * other host serves the institute portal.
 */
export function scopeOfHost(host: string, portalHosts: PortalHosts): Scope {
  const name = hostName(host);
  const label = name.split('.')[0];
  for (const scope of ['admin', 'reseller'] as const) {
    const configured = portalHosts[scope];
    if (configured.size > 0 ? configured.has(name) : label === scope) return scope;
  }
  return 'institute';
}

/** The portal a path names after its locale (`/en/admin/…`), or null when it names none. */
export function scopeOfPath(pathAfterLocale: string): Scope | null {
  return (
    SCOPES.find((s) => pathAfterLocale === `/${s}` || pathAfterLocale.startsWith(`/${s}/`)) ?? null
  );
}

const intlMiddleware = createMiddleware(routing);

const POLICY_ORIGINS = policyOriginsFromEnv({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_WS_URL: process.env.NEXT_PUBLIC_WS_URL,
  S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT,
  S3_PUBLIC_BASE_URL: process.env.S3_PUBLIC_BASE_URL,
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
});

const POLICY_HEADER = 'Content-Security-Policy';
const NONCE_HEADER = 'x-nonce';
/** How Next.js carries a request header that a middleware set, on the middleware's response. */
const REQUEST_HEADER_PREFIX = 'x-middleware-request-';

/** A segment no page has: under the host's own portal the app answers it with its 404 page. */
const NO_SUCH_PAGE = '__no-such-page__';

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Skip static files and API routes
  if (pathname.startsWith('/_next') || pathname.startsWith('/api') || pathname.includes('.')) {
    return NextResponse.next();
  }

  // Next.js reads the nonce from the policy on the request and puts it on its own scripts;
  // the layouts read `x-nonce` for the one inline script that is ours (the theme).
  const nonce = btoa(crypto.randomUUID());
  const policy = buildContentSecurityPolicy({
    nonce,
    development: process.env.NODE_ENV === 'development',
    ...POLICY_ORIGINS,
  });
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set(POLICY_HEADER, policy);
  const withPolicy = (response: NextResponse): NextResponse => {
    response.headers.set(POLICY_HEADER, policy);
    return response;
  };
  const rewriteTo = (path: string, from: NextResponse): NextResponse => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    // Request headers next-intl set for the page (the resolved locale) travel with ours.
    for (const [name, value] of from.headers) {
      if (name.startsWith(REQUEST_HEADER_PREFIX)) {
        headers.set(name.slice(REQUEST_HEADER_PREFIX.length), value);
      }
    }
    const response = NextResponse.rewrite(url, { request: { headers } });
    // The locale cookie and the alternate links next-intl decided on.
    for (const [name, value] of from.headers) {
      if (!name.startsWith('x-middleware-')) response.headers.append(name, value);
    }
    return withPolicy(response);
  };

  const intlResponse = intlMiddleware(new NextRequest(request, { headers }));
  if (!intlResponse.ok) return intlResponse;

  // Read per request, at run time: names without NEXT_PUBLIC_ are not inlined by the build.
  const hostScope = scopeOfHost(
    request.headers.get('host') ?? '',
    portalHostsFromEnv({
      ADMIN_PORTAL_HOSTS: process.env.ADMIN_PORTAL_HOSTS,
      RESELLER_PORTAL_HOSTS: process.env.RESELLER_PORTAL_HOSTS,
    }),
  );
  const [, locale, ...segments] = pathname.split('/');
  const restPath = `/${segments.join('/')}`;
  const pathScope = scopeOfPath(restPath);

  // Each host serves one portal: another portal's pages do not exist here.
  if (pathScope !== null && pathScope !== hostScope) {
    return rewriteTo(`/${locale}/${hostScope}/${NO_SUCH_PAGE}`, intlResponse);
  }

  // The host's own portal is never part of a URL: an old bookmark is sent to the clean path.
  if (pathScope !== null) {
    const url = request.nextUrl.clone();
    url.pathname = `/${locale}${restPath.slice(pathScope.length + 1)}`;
    // Temporary: a browser keeps a permanent redirect for good.
    return withPolicy(NextResponse.redirect(url, 307));
  }

  // Root path or bare locale → the portal's login page
  const isRoot = restPath === '/' || restPath === '';
  return rewriteTo(`/${locale}/${hostScope}${isRoot ? '/login' : restPath}`, intlResponse);
}

function hostList(value: string | undefined): ReadonlySet<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map(hostName)
      .filter((name) => name !== ''),
  );
}

/** `Portal.Example.test:443` → `portal.example.test`. */
function hostName(host: string): string {
  return host.trim().toLowerCase().split(':')[0] ?? '';
}

export const config = {
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)'],
};
