// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { middleware, portalHostsFromEnv, scopeOfHost, scopeOfPath } from '../middleware';

const REWRITE = 'x-middleware-rewrite';

/** No configured portal hosts: development and e2e. */
const LABEL_RULE = portalHostsFromEnv({});

function visit(host: string, path: string) {
  return middleware(new NextRequest(`http://${host}${path}`, { headers: { host } }));
}

/** The path the app renders for this request (the request's own when nothing was rewritten). */
function served(host: string, path: string): string {
  const rewritten = visit(host, path).headers.get(REWRITE);
  return rewritten ? new URL(rewritten).pathname : path;
}

describe('locale and portal middleware', () => {
  it('should detect Hindi from browser preferences on a bare URL', () => {
    const response = middleware(
      new NextRequest('http://localhost:4202/account?tab=profile', {
        headers: { 'accept-language': 'hi-IN,hi;q=0.9,en;q=0.8' },
      }),
    );
    expect(response.headers.get('location')).toBe('http://localhost:4202/hi/account?tab=profile');
  });
  it('should honor an explicit locale over browser preferences', () => {
    const response = middleware(
      new NextRequest('http://localhost:4202/en/account', {
        headers: { 'accept-language': 'hi' },
      }),
    );
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe('en');
  });
  it('should reuse a locale cookie on subsequent visits', () => {
    const response = middleware(
      new NextRequest('http://localhost:4202/account', {
        headers: { cookie: 'NEXT_LOCALE=hi', 'accept-language': 'en' },
      }),
    );
    expect(response.headers.get('location')).toBe('http://localhost:4202/hi/account');
  });
  it.each(['admin', 'reseller'])('should preserve hostname portal rewrites for %s', (scope) => {
    const response = middleware(
      new NextRequest(`http://${scope}.localhost:4202/hi/account?tab=profile`, {
        headers: { host: `${scope}.localhost:4202` },
      }),
    );
    expect(response.headers.get('x-middleware-rewrite')).toBe(
      `http://${scope}.localhost:4202/hi/${scope}/account?tab=profile`,
    );
    // The locale next-intl resolved still reaches the rewritten page.
    expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe('hi');
  });
});

describe('scopeOfHost', () => {
  it.each([
    ['admin.localhost:4200', 'admin'],
    ['reseller.localhost:4200', 'reseller'],
    ['localhost:4200', 'institute'],
    ['admin.example.test', 'admin'],
    ['reseller.example.test', 'reseller'],
    ['app.example.test', 'institute'],
    ['administration.example.test', 'institute'],
    ['', 'institute'],
  ])('should serve %s as the %s portal', (host, scope) => {
    expect(scopeOfHost(host, LABEL_RULE)).toBe(scope);
  });

  describe('with configured portal hosts', () => {
    const configured = portalHostsFromEnv({
      ADMIN_PORTAL_HOSTS: ' Portal-Admin.example.test , ,ops.example.test,',
      RESELLER_PORTAL_HOSTS: 'portal-reseller.example.test',
    });

    it.each([
      ['portal-admin.example.test', 'admin'],
      ['ops.example.test', 'admin'],
      ['portal-reseller.example.test', 'reseller'],
      ['portal-admin.example.test:8443', 'admin'],
      ['PORTAL-RESELLER.Example.Test:443', 'reseller'],
      ['portal-app.example.test', 'institute'],
      // A listed portal is no longer chosen by the first label.
      ['admin.example.test', 'institute'],
      ['reseller.example.test', 'institute'],
      ['', 'institute'],
    ])('should serve %s as the %s portal', (host, scope) => {
      expect(scopeOfHost(host, configured)).toBe(scope);
    });

    it('should keep the label rule for a portal whose list is empty', () => {
      const adminOnly = portalHostsFromEnv({ ADMIN_PORTAL_HOSTS: 'portal-admin.example.test' });
      expect(scopeOfHost('reseller.localhost:4200', adminOnly)).toBe('reseller');
      expect(scopeOfHost('admin.localhost:4200', adminOnly)).toBe('institute');
    });

    it('should ignore a list of only commas and spaces', () => {
      const blank = portalHostsFromEnv({ ADMIN_PORTAL_HOSTS: ' , ,', RESELLER_PORTAL_HOSTS: '' });
      expect(scopeOfHost('admin.localhost:4200', blank)).toBe('admin');
      expect(scopeOfHost('reseller.localhost:4200', blank)).toBe('reseller');
    });
  });
});

describe('middleware: configured portal hosts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should serve a configured admin host the admin sign-in page', () => {
    vi.stubEnv('ADMIN_PORTAL_HOSTS', 'portal-admin.example.test');
    vi.stubEnv('RESELLER_PORTAL_HOSTS', 'portal-reseller.example.test');

    expect(served('portal-admin.example.test', '/en')).toBe('/en/admin/login');
    expect(served('portal-reseller.example.test', '/en/institutes')).toBe(
      '/en/reseller/institutes',
    );
    expect(served('portal-app.example.test', '/en')).toBe('/en/institute/login');
    expect(served('admin.example.test', '/en')).toBe('/en/institute/login');
  });

  it('should keep the label rule when the lists are empty', () => {
    vi.stubEnv('ADMIN_PORTAL_HOSTS', '');
    vi.stubEnv('RESELLER_PORTAL_HOSTS', '');

    expect(served('admin.localhost:4200', '/en')).toBe('/en/admin/login');
    expect(served('reseller.localhost:4200', '/en')).toBe('/en/reseller/login');
    expect(served('localhost:4200', '/en')).toBe('/en/institute/login');
  });
});

describe('scopeOfPath', () => {
  it.each([
    ['/admin/dashboard', 'admin'],
    ['/admin', 'admin'],
    ['/reseller/institutes', 'reseller'],
    ['/institute/people', 'institute'],
    ['/administration', null],
    ['/dashboard', null],
    ['/', null],
  ])('should read %s as %s', (path, scope) => {
    expect(scopeOfPath(path)).toBe(scope);
  });
});

describe('middleware: one portal per host', () => {
  it.each([
    ['localhost:4200', '/en/dashboard', '/en/institute/dashboard'],
    ['localhost:4200', '/en', '/en/institute/login'],
    ['admin.localhost:4200', '/en/institutes', '/en/admin/institutes'],
    ['reseller.localhost:4200', '/hi/billing/plans', '/hi/reseller/billing/plans'],
    // Only a whole first segment names a portal.
    ['admin.localhost:4200', '/en/institutes/new', '/en/admin/institutes/new'],
    ['localhost:4200', '/en/settings/institute', '/en/institute/settings/institute'],
  ])('should serve %s%s from %s', (host, path, target) => {
    expect(served(host, path)).toBe(target);
  });

  it.each([
    ['admin.localhost:4200', '/en/admin/dashboard', '/en/dashboard'],
    ['reseller.localhost:4200', '/hi/reseller/billing/plans', '/hi/billing/plans'],
    [
      'localhost:4200',
      '/hi/institute/people/students?status=ENROLLED&q=a%20b',
      '/hi/people/students?status=ENROLLED&q=a%20b',
    ],
    ['localhost:4200', '/en/institute', '/en'],
  ])('should send %s%s to the clean path', (host, path, clean) => {
    const response = visit(host, path);

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`http://${host}${clean}`);
    expect(response.headers.get(REWRITE)).toBeNull();
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    // One hop: the clean path is served, not redirected again.
    expect(visit(host, clean).headers.get('location')).toBeNull();
  });

  // 2130706433 is an address without a dot; a path with a dot never reaches the redirect.
  it.each([
    '/en/institute//evil',
    '/en/institute///2130706433/a',
    '/en/institute/%2F%2Fevil',
    '/en/institute/%2Fevil',
    '/en/institute/\\evil',
    '/en/institute/\\\\evil',
    '/en/institute/%5C%5Cevil',
    '/en/institute/@evil',
    '/en/institute/:80@evil',
    '/en/institute?next=//evil',
  ])('should redirect %s to a path under its locale on this host', (path) => {
    const location = visit('localhost:4200', path).headers.get('location');

    // Read as a browser reads it, absolute or relative to the address it asked.
    const target = new URL(location ?? '', 'http://localhost:4200/');
    expect(target.origin).toBe('http://localhost:4200');
    expect(target.pathname).toMatch(/^\/en(\/|$)/);
  });

  it.each([
    '//institute/evil',
    '///institute//evil',
    '/\\institute/evil',
    '/%2Finstitute/evil',
    '/evil/institute//evil',
    '/en//institute//evil',
  ])('should never send %s to another host or to a path that starts with two slashes', (path) => {
    const location = visit('localhost:4200', path).headers.get('location');
    if (location === null) return;

    const target = new URL(location, 'http://localhost:4200/');
    expect(target.origin).toBe('http://localhost:4200');
    expect(target.pathname).not.toMatch(/^[/\\]{2}/);
  });

  it.each([
    '/en/institute//evil.example',
    '/en/institute/%2F%2Fevil.example',
    '/en/institute/\\evil.example',
  ])('should not redirect %s, which has a dot and is left alone', (path) => {
    expect(visit('localhost:4200', path).headers.get('location')).toBeNull();
  });

  it('should keep a POST on this host, its method unchanged by the redirect', () => {
    const response = middleware(
      new NextRequest('http://localhost:4200/en/institute/leave', {
        method: 'POST',
        headers: { host: 'localhost:4200' },
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('http://localhost:4200/en/leave');
  });

  it('should add the locale first when a prefixed path has none', () => {
    const first = visit('localhost:4200', '/institute/leave?tab=pending').headers.get('location');
    expect(first).toMatch(/\/(en|hi)\/institute\/leave\?tab=pending$/);
    const { pathname, search } = new URL(first ?? '');
    expect(visit('localhost:4200', pathname + search).headers.get('location')).toMatch(
      /^http:\/\/localhost:4200\/(en|hi)\/leave\?tab=pending$/,
    );
  });

  it.each([
    ['localhost:4200', '/en/admin/login'],
    ['localhost:4200', '/en/admin/dashboard'],
    ['localhost:4200', '/en/reseller/institutes'],
    ['admin.localhost:4200', '/en/institute/dashboard'],
    ['admin.localhost:4200', '/en/reseller/login'],
    ['reseller.localhost:4200', '/en/admin/observability'],
    ['reseller.localhost:4200', '/hi/institute/people/students'],
    ['app.example.test', '/en/admin/login'],
  ])('should answer %s%s with a page that does not exist', (host, path) => {
    // Under the host's own portal, so the visitor gets that portal's ordinary 404 page.
    expect(served(host, path)).toMatch(
      new RegExp(`^/(en|hi)/${scopeOfHost(host, LABEL_RULE)}/__no-such-page__$`),
    );
  });
});

describe('middleware: content security policy', () => {
  it('should send a policy whose nonce differs on every response', () => {
    const first = visit('localhost:4200', '/en/dashboard').headers.get('content-security-policy');
    const second = visit('localhost:4200', '/en/dashboard').headers.get('content-security-policy');

    const nonce = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? '')?.[1];
    expect(nonce(first)).toMatch(/^[A-Za-z0-9+/=]{20,}$/);
    expect(nonce(first)).not.toBe(nonce(second));
    expect(first).toContain("frame-ancestors 'none'");
  });

  it('should hand the same nonce to the page it renders', () => {
    const response = visit('admin.localhost:4200', '/en/dashboard');
    const policy = response.headers.get('content-security-policy') ?? '';

    // How Next.js carries a request header the middleware set.
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(
      /'nonce-([^']+)'/.exec(policy)?.[1],
    );
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
  });

  it('should send the policy with the page of another portal that does not exist here', () => {
    expect(
      visit('localhost:4200', '/en/admin/login').headers.get('content-security-policy'),
    ).toContain("script-src 'self' 'nonce-");
  });

  it.each(['/_next/static/chunk.js', '/api/e2e-ready', '/favicon.ico'])(
    'should leave %s alone',
    (path) => {
      const response = visit('localhost:4200', path);
      expect(response.headers.get(REWRITE)).toBeNull();
      expect(response.headers.get('content-security-policy')).toBeNull();
    },
  );
});
