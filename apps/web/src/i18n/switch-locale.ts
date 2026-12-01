import { type Locale, localeCookie, localePath } from '@roviq/i18n';
import { createTranslator } from 'next-intl';
import type account from '../../messages/en/account.json';
import { loadMessages } from './client-messages';

let latest = 0;

/**
 * Changes the language of the page in place: `LocaleProvider` follows the URL, so the page keeps
 * its state and nothing is loaded from the server. Rejects, with nothing changed, when the texts
 * cannot be loaded. Of two switches at once the later one wins. Resolves with the new language's
 * account texts, for a message about the switch: the caller was rendered in the old one.
 */
export async function switchLocale(locale: Locale) {
  const request = ++latest;
  const messages = (await loadMessages(locale)) as { account: typeof account };
  const t = createTranslator({ locale, messages, namespace: 'account.language' });
  if (request !== latest) return t;
  // A link without a language is sent to the one the cookie names.
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every browser we support
  document.cookie = localeCookie(locale);
  const { pathname, search, hash } = window.location;
  window.history.replaceState(null, '', `${localePath(pathname, locale)}${search}${hash}`);
  return t;
}
