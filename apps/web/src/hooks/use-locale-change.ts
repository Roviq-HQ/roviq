'use client';

import { useAuth } from '@roviq/auth';
import { type Locale, localeOfPath, locales } from '@roviq/i18n';
import { switchLocale } from '@web/i18n/switch-locale';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

/** Topbar language switch: changes the texts in place, then saves the account's language. */
export function useLocaleChange() {
  const { user, isImpersonated, savePreferredLocale } = useAuth();
  const t = useTranslations('account.language');

  return async function changeLocale(value: string) {
    const locale = locales.find((candidate): candidate is Locale => candidate === value);
    if (!locale) return;
    let switched: Awaited<ReturnType<typeof switchLocale>>;
    try {
      switched = await switchLocale(locale);
    } catch {
      toast.error(t('switchFailed'));
      return;
    }
    // An impersonator must not change the impersonated user's saved language.
    if (!user || isImpersonated) return;
    try {
      await savePreferredLocale(locale);
    } catch {
      // A later pick replaced this one, and its own save counts.
      if (localeOfPath(window.location.pathname) !== locale) return;
      toast.error(switched('switchedNotSaved'));
    }
  };
}
