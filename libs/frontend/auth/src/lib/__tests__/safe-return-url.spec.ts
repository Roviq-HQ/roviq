import { describe, expect, it } from 'vitest';
import { sanitizeReturnUrl } from '../safe-return-url';

describe('sanitizeReturnUrl', () => {
  it('accepts same-origin relative paths', () => {
    expect(sanitizeReturnUrl('/institute/people/students/123')).toBe(
      '/institute/people/students/123',
    );
    expect(sanitizeReturnUrl('/en/institute/dashboard?tab=x')).toBe(
      '/en/institute/dashboard?tab=x',
    );
  });

  it('rejects absolute URLs (open-redirect)', () => {
    expect(sanitizeReturnUrl('https://evil.com')).toBeNull();
    expect(sanitizeReturnUrl('http://evil.com/path')).toBeNull();
  });

  it('rejects protocol-relative and backslash variants that resolve off-origin', () => {
    expect(sanitizeReturnUrl('//evil.com')).toBeNull();
    expect(sanitizeReturnUrl('/\\evil.com')).toBeNull();
  });

  it('keeps the query and the fragment of a path', () => {
    expect(sanitizeReturnUrl('/en/people/students?page=2#row-7')).toBe(
      '/en/people/students?page=2#row-7',
    );
  });

  it.each([
    ['a tab between the slashes', '/\t/evil.com'],
    ['a newline between the slashes', '/\n/evil.com'],
    ['a carriage return between the slashes', '/\r/evil.com'],
    ['a tab before a backslash', '/\t\\evil.com'],
    ['a backslash later in the path', '/en\\evil.com'],
    ['a leading space', ' /en/dashboard'],
    ['a space inside', '/en/ dashboard'],
    ['a NUL character', '/en\u0000/dashboard'],
    ['three slashes', '///evil.com'],
    ['a dot segment before two slashes', '/.//evil.com'],
    ['an encoded dot segment before two slashes', '/%2e//evil.com'],
    ['a parent segment before two slashes', '/a/..//evil.com'],
    ['two parent segments', '/a/b/../..//evil.com'],
  ])('rejects %s', (_case, value) => {
    expect(sanitizeReturnUrl(value)).toBeNull();
  });

  it('rejects empty / nullish / non-rooted values', () => {
    expect(sanitizeReturnUrl(null)).toBeNull();
    expect(sanitizeReturnUrl(undefined)).toBeNull();
    expect(sanitizeReturnUrl('')).toBeNull();
    expect(sanitizeReturnUrl('relative/path')).toBeNull();
  });
});
