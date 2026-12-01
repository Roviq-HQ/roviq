import type { Locale } from '@roviq/i18n';
import { messages as en } from './messages.en';
import { messages as hi } from './messages.hi';

// Server only: a client component loads one language at a time with `client-messages.ts`.
const MESSAGES: Record<Locale, Record<string, unknown>> = { en, hi };

export function getLocaleMessages(locale: Locale): Record<string, unknown> {
  return MESSAGES[locale];
}
