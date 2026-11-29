import { describe, expect, it } from 'vitest';
import { notificationPath } from '../notification-path';

describe('notificationPath', () => {
  it.each([
    ['institute', '/institute/attendance', '/attendance'],
    ['institute', '/institute/account', '/account'],
    ['reseller', '/reseller/account', '/account'],
    [
      'platform',
      '/admin/institutes/019a0000-0000-7000-8000-000000000001',
      '/institutes/019a0000-0000-7000-8000-000000000001',
    ],
  ] as const)('accepts %s route %s and returns it without the portal', (scope, path, route) => {
    expect(notificationPath({ path }, scope)).toBe(route);
  });

  it.each([
    ['an absolute URL', 'https://evil.example/institute/attendance'],
    ['a protocol-relative URL', '//evil.example/institute'],
    ['a backslash host', '/\\evil.example'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['another portal', '/admin/institutes'],
    ['a path that climbs out', '/institute/../admin'],
    ['a query string', '/institute/attendance?next=https://evil.example'],
    ['a trailing slash', '/institute/'],
    ['a portal with no page', '/institute'],
    ['a relative path', 'institute/attendance'],
  ])('rejects %s', (_label, path) => {
    expect(notificationPath({ path }, 'institute')).toBeNull();
  });

  it('rejects missing data and a non-string path', () => {
    expect(notificationPath(null, 'institute')).toBeNull();
    expect(notificationPath({}, 'institute')).toBeNull();
    expect(notificationPath({ path: 42 }, 'institute')).toBeNull();
  });
});
