import { type Locale, locales } from './config';

/** The language a URL path names (`/hi/people`), or null when it names none. */
export function localeOfPath(pathname: string | null): Locale | null {
  const segment = pathname?.split('/')[1];
  return locales.find((locale) => locale === segment) ?? null;
}

/** The same path in another language. */
export function localePath(pathname: string, locale: Locale): string {
  if (localeOfPath(pathname) === null)
    return pathname === '/' ? `/${locale}` : `/${locale}${pathname}`;
  const rest = pathname.split('/').slice(2);
  return ['', locale, ...rest].join('/');
}
