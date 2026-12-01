import { describe, expect, it } from 'vitest';
import { localeOfPath, localePath } from '../locale-path';
import { localeCookie } from '../routing';

describe('locale paths', () => {
  it.each([
    ['/hi/people/students', 'hi'],
    ['/en', 'en'],
    ['/people/students', null],
    ['/highway', null],
    ['/', null],
    [null, null],
  ])('should read the language of %s as %s', (path, locale) => {
    expect(localeOfPath(path)).toBe(locale);
  });

  it.each([
    ['/en/people/students', '/hi/people/students'],
    ['/en', '/hi'],
    ['/en/', '/hi/'],
    ['/people', '/hi/people'],
    ['/', '/hi'],
    ['/en/en', '/hi/en'],
  ])('should move %s to %s', (path, expected) => {
    expect(localePath(path, 'hi')).toBe(expected);
  });

  it('should write the cookie next-intl reads', () => {
    expect(localeCookie('hi')).toBe('NEXT_LOCALE=hi; path=/; samesite=lax');
  });
});
