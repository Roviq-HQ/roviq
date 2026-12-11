import { PRODUCT_NAME } from '@roviq/common-types';
import { defineFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export const BILLING_MESSAGE_KINDS = [
  'subscription-activated',
  'subscription-pending',
  'subscription-canceled',
  'subscription-paused',
  'subscription-resumed',
  'subscription-ended',
  'suspension-scheduled',
  'payment-received',
  'payment-failed',
] as const;

export type BillingMessageKind = (typeof BILLING_MESSAGE_KINDS)[number];

export interface BillingEventParams {
  kind: BillingMessageKind;
  subscriptionId: string;
  instituteId: string;
  instituteName: string;
  planName: string;
  planAmount: number;
  planCurrency: string;
  /** ISO time billing suspends the institute at; set for `suspension-scheduled` only. */
  suspendsAt: string | null;
  /** The page the in-app notice opens, in the reader's own portal. */
  path: string;
}

interface Copy {
  subject: string;
  body: string;
}

function copy(p: BillingEventParams, locale: Locale): Copy {
  const { planName, planAmount, planCurrency } = p;
  const hi = locale === 'hi';
  switch (p.kind) {
    case 'subscription-activated':
      return hi
        ? { subject: 'सब्सक्रिप्शन ऐक्टिव', body: `${planName} की आपकी सब्सक्रिप्शन अब ऐक्टिव है।` }
        : {
            subject: 'Subscription activated',
            body: `Your subscription to ${planName} is now active.`,
          };
    case 'subscription-pending':
      return hi
        ? {
            subject: 'सब्सक्रिप्शन पेमेंट के लिए लंबित',
            body: `${planName} की सब्सक्रिप्शन बनाई गई है — इसे ऐक्टिव करने के लिए पेमेंट पूरा करें।`,
          }
        : {
            subject: 'Subscription pending payment',
            body: `A subscription to ${planName} has been created — complete payment to activate.`,
          };
    case 'subscription-canceled':
      return hi
        ? { subject: 'सब्सक्रिप्शन रद्द', body: `आपकी ${planName} सब्सक्रिप्शन रद्द कर दी गई है।` }
        : {
            subject: 'Subscription canceled',
            body: `Your ${planName} subscription has been canceled.`,
          };
    case 'subscription-paused':
      return hi
        ? { subject: 'सब्सक्रिप्शन रोकी गई', body: `आपकी ${planName} सब्सक्रिप्शन रोक दी गई है।` }
        : {
            subject: 'Subscription paused',
            body: `Your ${planName} subscription has been paused.`,
          };
    case 'subscription-resumed':
      return hi
        ? { subject: 'सब्सक्रिप्शन फिर से शुरू', body: `आपकी ${planName} सब्सक्रिप्शन फिर से शुरू हो गई है।` }
        : {
            subject: 'Subscription resumed',
            body: `Your ${planName} subscription has been resumed.`,
          };
    case 'subscription-ended':
      return hi
        ? { subject: 'सब्सक्रिप्शन समाप्त', body: `आपकी ${planName} सब्सक्रिप्शन की अवधि समाप्त हो गई है।` }
        : {
            subject: 'Subscription ended',
            body: `Your ${planName} subscription period has ended.`,
          };
    case 'suspension-scheduled': {
      const date = suspensionDate(p.suspendsAt, locale);
      return hi
        ? {
            subject: `${date} को ${p.instituteName} सस्पेंड हो जाएगा`,
            body: `${p.instituteName} का ${planName} प्लान खत्म हो चुका है और अभी कोई सब्सक्रिप्शन प्लान नहीं है। ${date} को ${PRODUCT_NAME} इसे सस्पेंड कर देगा और प्लान लगने तक इसके यूज़र ${PRODUCT_NAME} इस्तेमाल नहीं कर पाएँगे। उस तारीख से पहले अपने ${PRODUCT_NAME} पार्टनर से प्लान लगवाएँ; प्लान ऐक्टिव होते ही सस्पेंशन हट जाता है।`,
          }
        : {
            subject: `${p.instituteName} will be suspended on ${date}`,
            body: `${p.instituteName} has had no subscription plan since its ${planName} plan ended. On ${date} ${PRODUCT_NAME} will suspend it, and its users cannot use ${PRODUCT_NAME} until a plan is assigned. Ask your ${PRODUCT_NAME} partner to assign a plan before that date; the suspension is lifted as soon as a plan is active.`,
          };
    }
    case 'payment-received':
      return hi
        ? {
            subject: 'पेमेंट प्राप्त हुआ',
            body: `${planName} के लिए ${planAmount} ${planCurrency} का पेमेंट प्राप्त हुआ।`,
          }
        : {
            subject: 'Payment received',
            body: `Payment of ${planAmount} ${planCurrency} received for ${planName}.`,
          };
    case 'payment-failed':
      return hi
        ? {
            subject: 'पेमेंट फ़ेल',
            body: `${planName} का पेमेंट फ़ेल हुआ — कृपया अपना पेमेंट तरीका अपडेट करें।`,
          }
        : {
            subject: 'Payment failed',
            body: `Payment failed for ${planName} — please update your payment method.`,
          };
  }
}

/** The suspension day as institutes in India read it. */
function suspensionDate(suspendsAt: string | null, locale: Locale): string {
  if (!suspendsAt) return '';
  return new Date(suspendsAt).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export const billingEventType: RegularNotificationType<BillingEventParams> = {
  key: 'BILLING_EVENT',
  secret: false,
  settingsCategory: null,
  critical: true,
  flow: defineFlow({ steps: [step.parallel(['EMAIL', 'PUSH'])] }),
  digest: null,
  inAppCopy: (p) => ({
    title: localized((l) => copy(p, l).subject),
    body: localized((l) => copy(p, l).body),
    data: {
      subscriptionId: p.subscriptionId,
      instituteId: p.instituteId,
      kind: p.kind,
      path: p.path,
    },
  }),
  outsideCopy: (p, _channel, locale) => copy(p, locale),
};
