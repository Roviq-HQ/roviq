import { describe, expect, it } from 'vitest';
import { authScopeOfOrigin, portalHostsFromEnv } from '../portal-hosts.ts';

describe('authScopeOfOrigin', () => {
  const labelRule = portalHostsFromEnv({});
  const configured = portalHostsFromEnv({
    ADMIN_PORTAL_HOSTS: 'portal-admin.example.test',
    RESELLER_PORTAL_HOSTS: 'portal-reseller.example.test',
  });

  it.each([
    ['http://admin.localhost:4200', 'platform'],
    ['http://reseller.localhost:4200', 'reseller'],
    ['http://localhost:4200', 'institute'],
  ])('reads %s as the %s portal by the label rule', (origin, scope) => {
    expect(authScopeOfOrigin(origin, labelRule)).toBe(scope);
  });

  it.each([
    ['https://portal-admin.example.test', 'platform'],
    ['https://PORTAL-RESELLER.example.test:443', 'reseller'],
    ['https://admin.example.test', 'institute'],
    ['https://portal-app.example.test', 'institute'],
  ])('reads %s as the %s portal by the configured hosts', (origin, scope) => {
    expect(authScopeOfOrigin(origin, configured)).toBe(scope);
  });

  it.each(['', 'not a url', 'admin.localhost'])('answers null for %j', (origin) => {
    expect(authScopeOfOrigin(origin, labelRule)).toBeNull();
  });
});
