'use client';

import { type Locale, localeOfPath, rtlLocales } from '@roviq/i18n';
import { FormLocaleProvider } from '@roviq/ui/form/form-locale';
import { knownMessages, loadMessages, rememberMessages } from '@web/i18n/client-messages';
import { usePathname } from 'next/navigation';
import { NextIntlClientProvider, useLocale, useMessages } from 'next-intl';
import { useEffect, useReducer } from 'react';

/**
 * The language of the page follows the URL. The server renders one language; `switchLocale`
 * changes the URL without a navigation, and everything below gets the other texts where it
 * stands. Formats and the time zone come from the server's provider around this one.
 */
export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const serverLocale = useLocale() as Locale;
  const serverMessages = useMessages();
  const urlLocale = localeOfPath(usePathname()) ?? serverLocale;
  const [, showLoaded] = useReducer((n: number) => n + 1, 0);

  const switched = urlLocale === serverLocale ? undefined : knownMessages(urlLocale);
  const locale = switched ? urlLocale : serverLocale;
  const isMissing = urlLocale !== locale;

  useEffect(() => {
    rememberMessages(serverLocale, serverMessages);
  }, [serverLocale, serverMessages]);

  // The URL names a language this tab has not loaded: shown in the server's one until it has.
  useEffect(() => {
    if (isMissing) loadMessages(urlLocale).then(showLoaded, () => {});
  }, [isMissing, urlLocale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = rtlLocales.includes(locale) ? 'rtl' : 'ltr';
  }, [locale]);

  return (
    <NextIntlClientProvider locale={locale} messages={switched ?? serverMessages}>
      <FormLocaleProvider value={locale}>{children}</FormLocaleProvider>
    </NextIntlClientProvider>
  );
}
