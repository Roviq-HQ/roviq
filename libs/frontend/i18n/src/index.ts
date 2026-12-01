export type { Locale } from './lib/config';
export { defaultLocale, localeLabels, locales, rtlLocales } from './lib/config';
export {
  dateSchema,
  emptyStringToUndefined,
  optionalInt,
  phoneSchema,
  zodValidator,
} from './lib/form-schemas';
export { useDateLocale, useFormatDate, useFormatNumber } from './lib/formatting';
export type { I18nText } from './lib/i18n-text-schema';
export {
  buildI18nTextOptionalSchema,
  buildI18nTextSchema,
  i18nTextOptionalSchema,
  i18nTextSchema,
} from './lib/i18n-text-schema';
export { InstituteLocalesProvider, useInstituteLocales } from './lib/institute-locales';
export { localeOfPath, localePath } from './lib/locale-path';
export { mergeMessages } from './lib/merge-messages';
// NOTE: `intlMiddleware` / `intlMatcherConfig` intentionally NOT re-exported from
// this barrel. They pull in `next-intl/middleware` → `next/server`, which is a
// server-only runtime and breaks both happy-dom unit tests and client bundles.
// If a consumer needs them, import directly from '@roviq/i18n/lib/middleware'
// (or split into a dedicated '@roviq/i18n/server' entry point if that grows).
export { getPathname, Link, redirect, usePathname, useRouter } from './lib/navigation';
export { createRequestConfig } from './lib/request';
export { localeCookie, routing } from './lib/routing';
export { useI18nField } from './lib/use-i18n-field';
