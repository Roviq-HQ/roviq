import type { AuthScope } from './enums/auth.ts';

/** The three portals by the name the web app's routes use. */
export type WebPortal = 'admin' | 'reseller' | 'institute';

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
export function scopeOfHost(host: string, portalHosts: PortalHosts): WebPortal {
  const name = hostName(host);
  const label = name.split('.')[0];
  for (const portal of ['admin', 'reseller'] as const) {
    const configured = portalHosts[portal];
    if (configured.size > 0 ? configured.has(name) : label === portal) return portal;
  }
  return 'institute';
}

const AUTH_SCOPE_OF_PORTAL: Record<WebPortal, AuthScope> = {
  admin: 'platform',
  reseller: 'reseller',
  institute: 'institute',
};

/** The sign-in scope of the portal a page origin (`https://host:port`) serves; null when unparsable. */
export function authScopeOfOrigin(origin: string, portalHosts: PortalHosts): AuthScope | null {
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return null;
  }
  return AUTH_SCOPE_OF_PORTAL[scopeOfHost(host, portalHosts)];
}

function hostList(value: string | undefined): ReadonlySet<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map(hostName)
      .filter((name) => name !== ''),
  );
}

function hostName(host: string): string {
  return host.trim().toLowerCase().split(':')[0] ?? '';
}
