import { defaultLocale, type Locale, mergeMessages } from '@roviq/i18n';

type Messages = Record<string, unknown>;

// One chunk per language, downloaded only when somebody switches to it.
const LOADERS: Record<Locale, () => Promise<{ messages: Messages }>> = {
  en: () => import('./messages.en'),
  hi: () => import('./messages.hi'),
};

// Browser only: filled by effects and event handlers, so the server never shares it.
const known = new Map<Locale, Messages>();

/** The texts of a language this tab already holds. */
export function knownMessages(locale: Locale): Messages | undefined {
  return known.get(locale);
}

/** Keeps the texts the server sent with the page. */
export function rememberMessages(locale: Locale, messages: Messages): void {
  known.set(locale, messages);
}

/** The texts of a language, with English for a missing key, as the server sends them. */
export async function loadMessages(locale: Locale): Promise<Messages> {
  const held = known.get(locale);
  if (held) return held;
  const own = (await LOADERS[locale]()).messages;
  const messages =
    locale === defaultLocale ? own : mergeMessages(await loadMessages(defaultLocale), own);
  known.set(locale, messages);
  return messages;
}
