import { PRODUCT_NAME } from '@roviq/common-types';
import { defineFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export interface ResellerDeletedParams {
  resellerId: string;
  resellerName: string;
  /** The institute's name in every locale it was entered in; the copy falls back to English. */
  instituteName: Record<string, string>;
}

function nameIn(name: Record<string, string>, locale: Locale): string {
  return name[locale] || name.en || Object.values(name)[0] || '';
}

function subject(p: ResellerDeletedParams, locale: Locale): string {
  const institute = nameIn(p.instituteName, locale);
  return locale === 'hi'
    ? `${institute} को अब ${PRODUCT_NAME} सीधे सँभालता है`
    : `${institute} is now managed directly by ${PRODUCT_NAME}`;
}

/**
 * What changed and for which institute, what stays, what to do and whom to contact, and that it
 * comes once (docs/frontend.md → "Messages that report a problem").
 */
function body(p: ResellerDeletedParams, locale: Locale): string {
  const institute = nameIn(p.instituteName, locale);
  if (locale === 'hi') {
    return `${institute} अब ${p.resellerName} के साथ नहीं है; अब ${PRODUCT_NAME} इसे सीधे सँभालता है। आपके स्टाफ़, स्टूडेंट और गार्जियन के लिए कुछ नहीं बदलता: अकाउंट, डेटा और साइन-इन वही रहेंगे। आपको कुछ नहीं करना है। मदद या बिलिंग के सवाल के लिए अब ${p.resellerName} की जगह ${PRODUCT_NAME} सपोर्ट से संपर्क करें। यह मैसेज एक बार भेजा जाता है।`;
  }
  return `${institute} is no longer with ${p.resellerName}; ${PRODUCT_NAME} now manages it directly. Nothing changes for your staff, students and guardians: accounts, data and sign-in stay the same. You do not need to do anything. For help or billing questions, contact ${PRODUCT_NAME} support instead of ${p.resellerName}. This message is sent once.`;
}

export const resellerDeletedType: RegularNotificationType<ResellerDeletedParams> = {
  key: 'RESELLER_DELETED',
  secret: false,
  settingsCategory: null,
  critical: false,
  flow: defineFlow({ steps: [step.parallel(['EMAIL', 'PUSH'])] }),
  digest: null,
  inAppCopy: (p) => ({
    title: localized((l) => subject(p, l)),
    body: localized((l) => body(p, l)),
    data: { resellerId: p.resellerId, path: '/institute/billing' },
  }),
  outsideCopy: (p, _channel, locale) => ({ subject: subject(p, locale), body: body(p, locale) }),
};
