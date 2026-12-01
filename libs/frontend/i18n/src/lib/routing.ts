import { defineRouting } from 'next-intl/routing';
import { defaultLocale, type Locale, locales } from './config';

// Remembers the chosen language: sent over HTTPS only in production, and not with requests
// other sites make.
const LOCALE_COOKIE = {
  name: 'NEXT_LOCALE',
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
} as const;

export const routing = defineRouting({
  locales,
  defaultLocale,
  localePrefix: 'always',
  localeCookie: LOCALE_COOKIE,
});

/** The language cookie as `document.cookie` takes it, with the attributes next-intl gives it. */
export function localeCookie(locale: Locale): string {
  const { name, sameSite, secure } = LOCALE_COOKIE;
  return `${name}=${locale}; path=/; samesite=${sameSite}${secure ? '; secure' : ''}`;
}
