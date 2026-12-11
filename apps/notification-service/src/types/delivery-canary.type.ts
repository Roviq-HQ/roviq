import { MessageTemplateCategory, PRODUCT_NAME } from '@roviq/common-types';
import type { SmsTemplate } from '../delivery/sms/sms-template.ts';
import {
  OPEN_ROVIQ,
  renderTemplate,
  type WhatsAppTemplate,
} from '../delivery/whatsapp/whatsapp-template.ts';
import type { Locale, PlatformNotificationType } from './notification-type.ts';

export interface DeliveryCanaryParams {
  /** ISO time the schedule asked for this check. */
  requestedAt: string;
}

/** "24 Nov 2026, 10:15 IST": the check's time, so a person reading the inbox can tell them apart. */
function checkTime(p: DeliveryCanaryParams, locale: Locale): string {
  const formatted = new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(p.requestedAt));
  return `${formatted} IST`;
}

export const deliveryCanarySms: SmsTemplate<DeliveryCanaryParams> = {
  key: 'DELIVERY_CANARY',
  body: {
    en: `${PRODUCT_NAME}: Delivery check of {{1}}. This message tests sending; no action is needed.`,
    hi: `${PRODUCT_NAME}: {{1}} की डिलीवरी जाँच। यह संदेश भेजने की जाँच है; कुछ करने की ज़रूरत नहीं।`,
  },
  variables: (p, locale) => [checkTime(p, locale)],
  exactPositions: [],
  maxSegments: { en: 1, hi: 2 },
};

export const deliveryCanaryWhatsApp: WhatsAppTemplate<DeliveryCanaryParams> = {
  // v2: the provider classed v1 as marketing; a utility body names what it is about for the reader.
  name: 'delivery_canary_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: `Service update for your ${PRODUCT_NAME} account: message delivery was checked at {{1}} and is working. No action is needed.`,
    hi: `आपके ${PRODUCT_NAME} खाते की सेवा सूचना: संदेश वितरण की जाँच {{1}} पर की गई और वह ठीक काम कर रहा है। कुछ करने की ज़रूरत नहीं।`,
  },
  variables: (p, locale) => [checkTime(p, locale)],
  buttonPath: () => 'login',
  buttonLabel: OPEN_ROVIQ,
  example: { requestedAt: '2026-11-24T04:45:00.000Z' },
};

/**
 * The platform's scheduled test message (ROV-329): sent at once to the platform's own address,
 * never an in-app row, never about an institute.
 */
export const deliveryCanaryType: PlatformNotificationType<DeliveryCanaryParams> = {
  key: 'DELIVERY_CANARY',
  platform: true,
  outsideCopy: (p, channel, locale) => {
    if (channel === 'SMS') {
      return {
        subject: '',
        body: renderTemplate(deliveryCanarySms.body[locale], [checkTime(p, locale)]),
      };
    }
    if (channel === 'WHATSAPP') {
      return {
        subject: '',
        body: renderTemplate(deliveryCanaryWhatsApp.body[locale], [checkTime(p, locale)]),
      };
    }
    return locale === 'hi'
      ? {
          subject: `${PRODUCT_NAME} डिलीवरी जाँच ${checkTime(p, locale)}`,
          body: `यह मैसेज जाँचता है कि ${PRODUCT_NAME} मैसेज भेज पा रहा है। कुछ करने की ज़रूरत नहीं।`,
        }
      : {
          subject: `${PRODUCT_NAME} delivery check ${checkTime(p, locale)}`,
          body: `This message checks that ${PRODUCT_NAME} can send messages. No action is needed.`,
        };
  },
};
