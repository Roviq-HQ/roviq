import { defineFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export interface MessagingSenderUsageParams {
  senderId: string;
  /** The number as people see it. */
  displayNumber: string;
  /** Whose number it is: the institute's name in each locale, or null for the platform's. */
  owner: Record<string, string> | null;
  /** The institute whose share of the platform's number was reached; null for the number itself. */
  shareOf: Record<string, string> | null;
  /** Percent of the limit: 50, 60, 70, 80, 90 or 100. */
  threshold: number;
  /** Messages sent in the last 24 hours. */
  sent: number;
  cap: number;
}

function nameIn(name: Record<string, string>, locale: Locale): string {
  return name[locale] || name.en || Object.values(name)[0] || '';
}

const count = (value: number) => new Intl.NumberFormat('en-IN').format(value);

/** "the platform's WhatsApp number +91…", "the WhatsApp number +91… of <institute>". */
function numberOf(p: MessagingSenderUsageParams, locale: Locale): string {
  if (locale === 'hi') {
    return p.owner === null
      ? `प्लेटफ़ॉर्म के WhatsApp नंबर ${p.displayNumber}`
      : `${nameIn(p.owner, locale)} के WhatsApp नंबर ${p.displayNumber}`;
  }
  return p.owner === null
    ? `the platform's WhatsApp number ${p.displayNumber}`
    : `the WhatsApp number ${p.displayNumber} of ${nameIn(p.owner, locale)}`;
}

function subject(p: MessagingSenderUsageParams, locale: Locale): string {
  if (p.shareOf !== null) {
    const institute = nameIn(p.shareOf, locale);
    return locale === 'hi'
      ? `${institute} ने WhatsApp की अपनी रोज़ की लिमिट का ${p.threshold}% इस्तेमाल कर लिया`
      : `${institute} has used ${p.threshold}% of its daily WhatsApp share`;
  }
  return locale === 'hi'
    ? `${numberOf(p, locale)} की रोज़ की लिमिट ${p.threshold}% इस्तेमाल हो गई`
    : `${capitalized(numberOf(p, locale))} has used ${p.threshold}% of its daily limit`;
}

/**
 * What happened and to which number, who it affects, what to do first and where, when it ends
 * (docs/frontend.md → "Messages that report a problem").
 */
function body(p: MessagingSenderUsageParams, locale: Locale): string {
  const sent = count(p.sent);
  const cap = count(p.cap);
  const number = numberOf(p, locale);
  if (locale === 'hi') {
    const what =
      p.shareOf === null
        ? `${number} से पिछले 24 घंटों में ${sent} मैसेज गए; लिमिट ${cap} है।`
        : `${nameIn(p.shareOf, locale)} ने पिछले 24 घंटों में ${number} से ${sent} मैसेज भेजे; इस संस्थान की लिमिट ${cap} है।`;
    const effect =
      p.threshold >= 100
        ? 'अब साधारण मैसेज नहीं जा रहे, और ज़रूरी मैसेज रुककर जाएँगे।'
        : 'लिमिट पूरी होने पर साधारण मैसेज नहीं जाएँगे, और ज़रूरी मैसेज रुककर जाएँगे।';
    const todo =
      p.shareOf === null
        ? 'पहले देखें कि कौन सा संस्थान ज़्यादा मैसेज भेज रहा है (एडमिन API में adminWhatsAppUsage)। ज़रूरत हो, तो प्रोवाइडर से नंबर की लिमिट बढ़वाएँ और फिर adminUpdateMessagingSender से dailyCap बढ़ाएँ।'
        : 'पहले देखें कि यह संस्थान इतने मैसेज क्यों भेज रहा है। ज़रूरत हो, तो एडमिन API में adminUpdateMessagingSender से instituteDailyCap बढ़ाएँ; यह लिमिट हर संस्थान के लिए एक ही है।';
    return `${what} ${effect} ${todo} 24 घंटे से पुराने मैसेज अपने आप गिनती से हट जाते हैं। हर स्तर का मैसेज दिन में एक बार आता है।`;
  }
  const what =
    p.shareOf === null
      ? `${capitalized(number)} sent ${sent} messages in the last 24 hours; its limit is ${cap}.`
      : `${nameIn(p.shareOf, locale)} sent ${sent} messages through ${number} in the last 24 hours; its share is ${cap}.`;
  const effect =
    p.threshold >= 100
      ? 'Ordinary messages are now skipped, and critical ones wait.'
      : 'At the limit, ordinary messages are skipped and critical ones wait.';
  const todo =
    p.shareOf === null
      ? "First find the institute that is sending (adminWhatsAppUsage in the admin API). If the limit is too low, have the provider raise the number's limit, then raise dailyCap with adminUpdateMessagingSender."
      : 'First check why this institute is sending so much. If the share, one setting for every institute, is too low, raise instituteDailyCap with adminUpdateMessagingSender in the admin API.';
  return `${what} ${effect} ${todo} Messages older than 24 hours leave the count by themselves. Each level is reported once a day.`;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Goes by email and in the app only: it must not depend on the sender that is filling up
 * (ROV-331). Critical, so nothing holds it back.
 */
export const messagingSenderUsageType: RegularNotificationType<MessagingSenderUsageParams> = {
  key: 'MESSAGING_SENDER_USAGE',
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
