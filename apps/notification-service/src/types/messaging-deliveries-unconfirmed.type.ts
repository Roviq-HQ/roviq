import { defineFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export interface MessagingDeliveriesUnconfirmedParams {
  senderId: string;
  /** The number as people see it. */
  displayNumber: string;
  /** Whose number it is: the institute's name in each locale, or null for the platform's. */
  owner: Record<string, string> | null;
  /** The template category of the messages; null for messages sent without a template. */
  category: string | null;
  /** Messages of the last 24 hours the provider took and never reported on. */
  count: number;
}

function nameIn(name: Record<string, string>, locale: Locale): string {
  return name[locale] || name.en || Object.values(name)[0] || '';
}

const amount = (value: number) => new Intl.NumberFormat('en-IN').format(value);

function numberOf(p: MessagingDeliveriesUnconfirmedParams, locale: Locale): string {
  if (locale === 'hi') {
    return p.owner === null
      ? `प्लेटफ़ॉर्म के WhatsApp नंबर ${p.displayNumber}`
      : `${nameIn(p.owner, locale)} के WhatsApp नंबर ${p.displayNumber}`;
  }
  return p.owner === null
    ? `the platform's WhatsApp number ${p.displayNumber}`
    : `the WhatsApp number ${p.displayNumber} of ${nameIn(p.owner, locale)}`;
}

/** What kind of message it was, in the reader's words. */
function kindOf(category: string | null, locale: Locale): string {
  switch (category) {
    case 'AUTHENTICATION':
      return locale === 'hi' ? 'साइन इन कोड वाले' : 'sign-in code';
    case 'UTILITY':
      return locale === 'hi' ? 'अलर्ट वाले' : 'alert';
    case 'MARKETING':
      return locale === 'hi' ? 'प्रमोशन वाले' : 'promotional';
    default:
      return locale === 'hi' ? 'बिना टेम्पलेट के' : 'free-text';
  }
}

function subject(p: MessagingDeliveriesUnconfirmedParams, locale: Locale): string {
  const kind = kindOf(p.category, locale);
  return locale === 'hi'
    ? `${numberOf(p, locale)} के ${amount(p.count)} ${kind} WhatsApp मैसेज की डिलीवरी कन्फ़र्म नहीं हुई`
    : `${amount(p.count)} ${kind} WhatsApp messages from ${numberOf(p, locale)} were not confirmed delivered`;
}

/**
 * What happened and to which number, who it affects, what to do first and where, when it ends
 * (docs/frontend.md → "Messages that report a problem").
 */
function body(p: MessagingDeliveriesUnconfirmedParams, locale: Locale): string {
  const count = amount(p.count);
  const number = numberOf(p, locale);
  const kind = kindOf(p.category, locale);
  const code = p.category === 'AUTHENTICATION';
  if (locale === 'hi') {
    const what = `पिछले 24 घंटों में प्रोवाइडर ने ${number} से ${count} ${kind} मैसेज ले लिए, पर उनके पहुँचने या फ़ेल होने की कोई रिपोर्ट नहीं भेजी।`;
    const effect = code
      ? 'जिन लोगों को ये कोड जाने थे, उन्हें शायद मिले ही नहीं, इसलिए वे कोड से साइन इन नहीं कर पा रहे; पासवर्ड से साइन इन चलता रहेगा।'
      : 'जिन लोगों को ये मैसेज जाने थे, उन्हें शायद मिले ही नहीं।';
    const todo =
      'पहले एडमिन पोर्टल में मॉनिटरिंग पेज पर इस नंबर की डिलीवरी जाँच और आख़िरी फ़ेल कोड देखें। फिर प्रोवाइडर के कंसोल में नंबर की क्वालिटी, मैसेज लिमिट, पेमेंट का तरीक़ा और इस तरह के टेम्पलेट की मंज़ूरी देखें।';
    return `${what} ${effect} ${todo} रिपोर्ट आने पर या मैसेज 24 घंटे से पुराने होने पर यह गिनती अपने आप घट जाती है। यह सूचना हर नंबर और मैसेज के प्रकार के लिए दिन में एक बार आती है।`;
  }
  const what = `In the last 24 hours the provider accepted ${count} ${kind} messages from ${number} and never reported them delivered or failed.`;
  const effect = code
    ? 'The people these codes were for have most likely not received them, so they cannot sign in by code; signing in with a password still works.'
    : 'The people these messages were for have most likely not received them.';
  const todo =
    "First open Monitoring in the admin portal and read this number's delivery checks and last failure code. Then check, in the provider's console, the number's quality, its messaging limit, the payment method and the approval of this kind of template.";
  return `${what} ${effect} ${todo} The count drops by itself when reports arrive or the messages are older than 24 hours. This is reported once a day for each number and kind of message.`;
}

/**
 * Goes by email and in the app only: it must not depend on the sender it is about (#689).
 * Critical, so nothing holds it back.
 */
export const messagingDeliveriesUnconfirmedType: RegularNotificationType<MessagingDeliveriesUnconfirmedParams> =
  {
    key: 'MESSAGING_DELIVERIES_UNCONFIRMED',
    secret: false,
    settingsCategory: null,
    critical: true,
    flow: defineFlow({ steps: [step.channel('EMAIL')] }),
    digest: null,
    inAppCopy: (p) => ({
      title: localized((l) => subject(p, l)),
      body: localized((l) => body(p, l)),
      data: { senderId: p.senderId, path: '/admin/monitoring' },
    }),
    outsideCopy: (p, _channel, locale) => ({ subject: subject(p, locale), body: body(p, locale) }),
  };
