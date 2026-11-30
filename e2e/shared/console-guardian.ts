/**
 * Console Guardian — Playwright fixture that passively monitors browser console,
 * network, and accessibility throughout all E2E tests and fails if errors are detected.
 *
 * Catches:
 * - Missing i18n keys (next-intl logs `IntlError: MISSING_MESSAGE: Could not resolve 'key'`)
 * - Unhandled React errors, hydration mismatches
 * - GraphQL responses with `errors` array (Apollo silently returns { data: null, errors: [...] })
 * - Any console.error() call
 * - Uncaught exceptions and unhandled promise rejections
 * - WCAG 2.x accessibility violations (via @axe-core/playwright) — only
 *   `critical` impact fails the test; `serious`/`moderate`/`minor` are
 *   surfaced as test annotations for triage
 *
 * Usage:
 *   import { test, expect } from '../../shared/console-guardian';
 *   // Every test automatically gets monitoring. Zero additional code needed.
 *
 * Opt out per-test:
 *   test.use({ failOnConsoleErrors: false });
 *   test.use({ checkAccessibility: false });
 *
 * Location: e2e/shared/console-guardian.ts
 */

import AxeBuilder from '@axe-core/playwright';
import { test as base, type ConsoleMessage, expect } from '@playwright/test';
import { formatGraphQLError } from '@roviq/common-types';
import type { GraphQLFormattedError } from 'graphql';
import { E2E_SESSION_PREFIX, restoreCapturedSession } from './auth-helpers';
import { freshAuthStateForPath } from './auth-state';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ConsoleEntry {
  type: string;
  text: string;
  url: string;
  location: { url: string; lineNumber: number; columnNumber: number } | null;
}

interface GraphQLError {
  operationName: string | null;
  errors: GraphQLFormattedError[];
}

interface A11yViolation {
  id: string;
  impact: string | undefined;
  description: string;
  nodes: number;
  helpUrl: string;
}

interface ConsoleGuardianFixture {
  /** Set to false to disable console/graphql error assertions for a specific test. */
  failOnConsoleErrors: boolean;
  /**
   * Enable WCAG accessibility scanning on the final page state after each test.
   * Default: false. Enable per-project in playwright.config.ts:
   *   use: { checkAccessibility: true }
   */
  checkAccessibility: boolean;
  /** All collected console errors. Available in test body if you need to inspect. */
  consoleErrors: ConsoleEntry[];
  /** All collected console warnings. Not auto-failed, but available for assertions. */
  consoleWarnings: ConsoleEntry[];
  /** Missing i18n keys extracted from console errors. */
  missingI18nKeys: string[];
  /** GraphQL responses that contained errors. */
  graphqlErrors: GraphQLError[];
  /**
   * Pre-configured AxeBuilder for manual accessibility scans within a test.
   * Uses consistent WCAG tags + excludes. Call `(await makeAxeBuilder()).analyze()`.
   */
  makeAxeBuilder: () => AxeBuilder;
}

// ─── Ignored patterns ────────────────────────────────────────────────────────
// Add patterns here for console errors that are expected/benign.

const IGNORED_ERROR_PATTERNS: RegExp[] = [
  // Next.js hot reload noise in dev
  /Fast Refresh/i,
  /\[HMR\]/,
  // Chromium DevTools noise
  /Download the React DevTools/,
  // Favicon 404 (common in local dev)
  /favicon\.ico.*404/,
  // WebSocket reconnection attempts (expected during test setup)
  /WebSocket connection to .* failed/,
  // Radix UI nested interactive element warnings
  /cannot be a descendant of|cannot contain a nested/,
  // Browser resource load failures (404s on navigation — expected for unimplemented pages)
  /Failed to load resource: the server responded with a status of 404/,
];

// GraphQL error codes that are expected and should not fail the test.
// Add codes here only if they represent intentionally-tested error paths.
const IGNORED_GRAPHQL_CODES = new Set<string>([]);

// WCAG rule tags to check — matches Accessibility Insights for Web behavior
const AXE_WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

// ─── i18n detection ──────────────────────────────────────────────────────────
// next-intl default onError logs:
//   "IntlError: MISSING_MESSAGE: Could not resolve `key` in messages for locale `en`"

const I18N_MISSING_KEY_PATTERN = /IntlError: MISSING_MESSAGE: Could not resolve [`'](.+?)[`']/;

const I18N_FALLBACK_PATTERN = /is not yet translated$/;

// ─── Fixture ─────────────────────────────────────────────────────────────────

export const test = base.extend<ConsoleGuardianFixture>({
  failOnConsoleErrors: [true, { option: true }],
  // WCAG a11y scan runs automatically after each test. To disable:
  //   Per-project: use: { checkAccessibility: false } in playwright.config.ts
  //   Per-test:    test.use({ checkAccessibility: false });
  checkAccessibility: [true, { option: true }],
  consoleErrors: [[], { option: true }],
  consoleWarnings: [[], { option: true }],
  missingI18nKeys: [[], { option: true }],
  graphqlErrors: [[], { option: true }],

  // A saved sign-in is signed in again before it is old enough to be renewed mid-run
  // (./auth-state.ts says why).
  storageState: async ({ storageState, browser }, use, testInfo) => {
    await use(
      typeof storageState === 'string'
        ? await freshAuthStateForPath(browser, storageState, testInfo.timeout)
        : storageState,
    );
  },

  makeAxeBuilder: async ({ page }, use) => {
    await use(() => new AxeBuilder({ page }).withTags([...AXE_WCAG_TAGS]));
  },

  page: async ({ page, failOnConsoleErrors, checkAccessibility }, use, testInfo) => {
    // Restore sessionStorage tokens from localStorage (persisted by auth setup).
    // addInitScript runs before any page script on every navigation.
    await page.addInitScript(restoreCapturedSession, E2E_SESSION_PREFIX);

    const errors: ConsoleEntry[] = [];
    const warnings: ConsoleEntry[] = [];
    const missingKeys: string[] = [];
    const pageErrors: string[] = [];
    const gqlErrors: GraphQLError[] = [];

    // Promises for async response body parsing — resolved in teardown
    const pendingResponseChecks: Promise<void>[] = [];

    // ── Console message listener ──
    const onConsole = (msg: ConsoleMessage) => {
      const text = msg.text();
      const entry: ConsoleEntry = {
        type: msg.type(),
        text,
        url: msg.location().url,
        location: msg.location(),
      };

      if (msg.type() === 'error') {
        if (IGNORED_ERROR_PATTERNS.some((p) => p.test(text))) return;

        errors.push(entry);

        const i18nMatch = text.match(I18N_MISSING_KEY_PATTERN);
        if (i18nMatch) {
          missingKeys.push(i18nMatch[1]);
        }
      }

      if (msg.type() === 'warning') {
        warnings.push(entry);

        if (I18N_FALLBACK_PATTERN.test(text)) {
          const key = text.replace(' is not yet translated', '');
          missingKeys.push(key);
        }
      }
    };

    // ── Uncaught exception listener ──
    const onPageError = (error: Error) => {
      pageErrors.push(`${error.name}: ${error.message}`);
      errors.push({
        type: 'pageerror',
        text: `Uncaught: ${error.name}: ${error.message}`,
        url: '',
        location: null,
      });
    };

    // ── GraphQL response listener ──
    // page.on('response') callback must be sync — push a promise and await later.
    const onResponse = (response: import('@playwright/test').Response) => {
      const url = response.url();
      if (!url.includes('/api/graphql')) return;
      // Only check HTTP 200 responses — 4xx/5xx already fail visibly
      if (response.status() !== 200) return;

      const check = response
        .json()
        .then((body: { errors?: GraphQLFormattedError[] }) => {
          if (!body.errors || body.errors.length === 0) return;

          // Filter out ignored error codes
          const realErrors = body.errors.filter(
            (e) => !IGNORED_GRAPHQL_CODES.has((e.extensions?.code as string | undefined) ?? ''),
          );
          if (realErrors.length === 0) return;

          // Try to extract operationName from the request body
          let operationName: string | null = null;
          try {
            const reqBody = response.request().postDataJSON();
            operationName = reqBody?.operationName ?? null;
          } catch {
            // postDataJSON() can throw if body is not JSON
          }

          gqlErrors.push({ operationName, errors: realErrors });
        })
        .catch(() => {
          // response.json() throws if body is not JSON (e.g. WebSocket upgrade) — ignore
        });

      pendingResponseChecks.push(check);
    };

    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    page.on('response', onResponse);

    // ── Run the test ──
    await use(page);

    // ── Post-test teardown ──
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);

    // Wait for all pending GraphQL response checks to complete
    await Promise.allSettled(pendingResponseChecks);

    // ── Build failure report ──
    const failures: string[] = [];

    if (missingKeys.length > 0) {
      const unique = [...new Set(missingKeys)];
      failures.push(
        `Missing i18n keys (${unique.length}):\n${unique.map((k) => `  - ${k}`).join('\n')}`,
      );
    }

    if (gqlErrors.length > 0) {
      failures.push(
        `GraphQL errors (${gqlErrors.length}):\n${gqlErrors
          .map((e) => {
            const op = e.operationName ?? 'unknown';
            const msgs = e.errors.map((err) => formatGraphQLError(err));
            return `  - ${op}: ${msgs.join('; ')}`;
          })
          .join('\n')}`,
      );
    }

    const nonI18nErrors = errors.filter((e) => !I18N_MISSING_KEY_PATTERN.test(e.text));
    if (nonI18nErrors.length > 0) {
      failures.push(
        `Console errors (${nonI18nErrors.length}):\n${nonI18nErrors
          .map(
            (e) =>
              `  - [${e.type}] ${e.text.substring(0, 200)}${e.text.length > 200 ? '...' : ''}` +
              (e.location ? ` (${e.location.url}:${e.location.lineNumber})` : ''),
          )
          .join('\n')}`,
      );
    }

    if (pageErrors.length > 0) {
      failures.push(
        `Uncaught exceptions (${pageErrors.length}):\n${pageErrors.map((e) => `  - ${e}`).join('\n')}`,
      );
    }

    // ── Accessibility scan (opt-in) ──
    if (checkAccessibility) {
      try {
        const a11yResults = await new AxeBuilder({ page })
          .withTags([...AXE_WCAG_TAGS])
          // Exclude third-party widgets whose DOM we don't control
          .exclude('[data-sonner-toaster]')
          // A frame with scripts off cannot run axe: the scan waits ~23 s on it and
          // pushes the test past its timeout (the reseller branding preview).
          .exclude('iframe[sandbox]')
          // Radix UI primitives generate DOM that triggers these rules but
          // cannot be fixed from application code (open Radix issues)
          .disableRules([
            'scrollable-region-focusable',
            'aria-hidden-focus',
            // Next.js App Router: client-side navigation may leave <title>
            // stale/empty on 'use client' pages. Root layout sets the default
            // title, but axe scans mid-navigation can miss it.
            'document-title',
          ])
          .analyze();

        // Only `critical` violations fail the test — missing labels, no focus
        // management, zero contrast. `serious` / `moderate` / `minor` still get
        // reported as annotations but don't block CI. This matches the Phase 10
        // test-strategy doc: log everything, block only on the real blockers.
        const critical = a11yResults.violations.filter((v) => v.impact === 'critical');
        const nonCritical = a11yResults.violations.filter((v) => v.impact !== 'critical');

        if (nonCritical.length > 0) {
          testInfo.annotations.push({
            type: 'a11y-non-critical',
            description: nonCritical
              .map(
                (v) =>
                  `[${v.impact ?? '?'}] ${v.id}: ${v.description} (${v.nodes.length} element${v.nodes.length > 1 ? 's' : ''})`,
              )
              .join('\n'),
          });
        }

        if (critical.length > 0) {
          const a11yViolations: A11yViolation[] = critical.map((v) => ({
            id: v.id,
            impact: v.impact ?? undefined,
            description: v.description,
            nodes: v.nodes.length,
            helpUrl: v.helpUrl,
          }));

          const nodeDetails = critical.flatMap((v) =>
            v.nodes.map(
              (n) => `    [${v.id}] ${n.target.join(' > ')} — ${n.html.substring(0, 120)}`,
            ),
          );

          failures.push(
            `Critical accessibility violations (${a11yViolations.length}):\n${a11yViolations
              .map(
                (v) =>
                  `  - [${v.impact ?? '?'}] ${v.id}: ${v.description} (${v.nodes} element${v.nodes > 1 ? 's' : ''})` +
                  `\n    ${v.helpUrl}`,
              )
              .join('\n')}` +
              (nodeDetails.length > 0 ? `\n  Failing elements:\n${nodeDetails.join('\n')}` : ''),
          );
        }
      } catch {
        // axe can fail if page navigated away or closed — don't crash the teardown
      }
    }

    if (failures.length > 0) {
      // Attach as test annotation so it shows in HTML report regardless of opt-out
      testInfo.annotations.push({
        type: 'console-guardian',
        description: failures.join('\n\n'),
      });

      if (failOnConsoleErrors) {
        expect(
          failures.length,
          `Console Guardian detected errors:\n\n${failures.join('\n\n')}`,
        ).toBe(0);
      }
    }
  },
});

export { expect };
