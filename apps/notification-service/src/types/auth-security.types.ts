import {
  MessageTemplateCategory,
  type NotificationTypeKey,
  PRODUCT_NAME,
} from '@roviq/common-types';
import { buttonPathOf } from '../delivery/whatsapp/template-variables.ts';
import {
  cleanVariable,
  renderTemplate,
  type WhatsAppTemplate,
} from '../delivery/whatsapp/whatsapp-template.ts';
import type { TypeTemplates } from '../delivery/whatsapp/whatsapp-templates.ts';
import { defineFlow, type NotificationFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export interface AuthSecurityParams {
  ip: string | null;
  /** ISO time of the event. */
  at: string;
  /** Deep link to the account page of the portal the event belongs to. */
  accountPath: string;
}

type AuthAlertKey = Extract<
  NotificationTypeKey,
  | 'AUTH_LOGIN'
  | 'AUTH_PASSWORD_RESET'
  | 'AUTH_NEW_DEVICE'
  | 'AUTH_ACCOUNT_LOCKED'
  | 'AUTH_SESSION_REVOKED'
>;

/** Product audience is in India; one fixed zone keeps the copy the same in every channel. */
function formatTime(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
    // hi-IN defaults to an English "am/pm"; Hindi copy reads a 24-hour clock.
    ...(locale === 'hi' ? { hourCycle: 'h23' } : {}),
  }).format(new Date(iso));
}

interface AuthCopy {
  subject: Record<Locale, string>;
  body(time: string, ip: string, locale: Locale): string;
}

const UNKNOWN_IP: Record<Locale, string> = { en: 'unknown', hi: 'अज्ञात' };

const COPY: Record<AuthAlertKey, AuthCopy> = {
  AUTH_LOGIN: {
    subject: { en: 'New sign-in to your account', hi: 'आपके अकाउंट में नया साइन-इन' },
    body: (time, ip, l) =>
      l === 'hi'
        ? `${time} पर IP ${ip} से नया साइन-इन हुआ। यदि यह आप नहीं थे, तो तुरंत अपना अकाउंट सुरक्षित करें।`
        : `A new sign-in was detected from IP ${ip} at ${time}. If this wasn't you, secure your account immediately.`,
  },
  AUTH_PASSWORD_RESET: {
    subject: { en: 'Password reset requested', hi: 'पासवर्ड रीसेट की रिक्वेस्ट' },
    body: (time, _ip, l) =>
      l === 'hi'
        ? `${time} पर आपके अकाउंट का पासवर्ड रीसेट करने की रिक्वेस्ट की गई। यदि यह आप नहीं थे, तो सहायता टीम से संपर्क करें।`
        : `A password reset was requested for your account at ${time}. If this wasn't you, contact support.`,
  },
  AUTH_NEW_DEVICE: {
    subject: { en: 'New device sign-in', hi: 'नए डिवाइस से साइन-इन' },
    body: (time, ip, l) =>
      l === 'hi'
        ? `${time} पर एक नए डिवाइस से आपके अकाउंट में साइन-इन हुआ (IP: ${ip})। अगर यह आपने नहीं किया, तो अपना अकाउंट सुरक्षित करें।`
        : `Your account was accessed from a new device at ${time} (IP: ${ip}). If this wasn't you, secure your account.`,
  },
  AUTH_ACCOUNT_LOCKED: {
    subject: { en: 'Account locked', hi: 'अकाउंट लॉक किया गया' },
    body: (time, _ip, l) =>
      l === 'hi'
        ? `${time} पर कई बार गलत कोशिशों के कारण आपका अकाउंट लॉक कर दिया गया है। इसे खुलवाने के लिए सहायता टीम से संपर्क करें।`
        : `Your account has been locked due to too many failed attempts at ${time}. Contact support to unlock.`,
  },
  AUTH_SESSION_REVOKED: {
    subject: { en: 'Session revoked', hi: 'सेशन रद्द किया गया' },
    body: (time, _ip, l) =>
      l === 'hi'
        ? `${time} पर आपके अकाउंट का एक सेशन रद्द किया गया। यदि यह आप नहीं थे, तो तुरंत अपना पासवर्ड बदलें।`
        : `A session was revoked for your account at ${time}. If this wasn't you, change your password immediately.`,
  },
};

const CHECK_ACCOUNT: Record<Locale, string> = { en: 'Check account', hi: 'अकाउंट देखें' };

function authWhatsApp(
  name: string,
  body: Record<Locale, string>,
): WhatsAppTemplate<AuthSecurityParams> {
  return {
    name,
    category: MessageTemplateCategory.UTILITY,
    body,
    variables: (p, locale) => [
      cleanVariable(formatTime(p.at, locale), locale === 'hi' ? 'अज्ञात समय' : 'an unknown time'),
      cleanVariable(p.ip ?? '', UNKNOWN_IP[locale]),
    ],
    buttonPath: (p) => buttonPathOf(p.accountPath),
    buttonLabel: CHECK_ACCOUNT,
    example: {
      ip: '203.0.113.9',
      at: '2026-11-23T06:00:00.000Z',
      accountPath: '/institute/account',
    },
  };
}

// v3: everyday Hindi; the English text is unchanged.
const passwordResetWhatsApp = authWhatsApp('auth_password_reset_v3', {
  en: `Security alert: a password reset was requested for your ${PRODUCT_NAME} account at {{1}} (IP: {{2}}). If this was not you, secure your account now.`,
  hi: `सिक्योरिटी अलर्ट: {{1}} पर आपके ${PRODUCT_NAME} अकाउंट का पासवर्ड रीसेट करने की रिक्वेस्ट की गई (IP: {{2}})। अगर यह आपने नहीं किया, तो अभी अपना अकाउंट सुरक्षित करें।`,
});

const newDeviceWhatsApp = authWhatsApp('auth_new_device_v3', {
  en: `Security alert: your ${PRODUCT_NAME} account was accessed from a new device at {{1}} (IP: {{2}}). If this was not you, secure your account now.`,
  hi: `सिक्योरिटी अलर्ट: {{1}} पर एक नए डिवाइस से आपके ${PRODUCT_NAME} अकाउंट में लॉग इन हुआ (IP: {{2}})। अगर यह आपने नहीं किया, तो अभी अपना अकाउंट सुरक्षित करें।`,
});

export const authPasswordResetWhatsApp: TypeTemplates<AuthSecurityParams> = {
  single: passwordResetWhatsApp,
};
export const authNewDeviceWhatsApp: TypeTemplates<AuthSecurityParams> = {
  single: newDeviceWhatsApp,
};

// A sign-in alert on every sign-in is noise outside the app.
const IN_APP_ONLY = defineFlow({ steps: [step.inAppOnly()] });
// Every channel at once and no wait: an account alert must reach the owner outside the app
// whatever the app reports. With a wait, whoever holds a stolen session could read or
// acknowledge the alert there and so stop the email about their own sign-in.
const BASE_FLOW = defineFlow({ steps: [step.parallel(['PUSH', 'EMAIL'])] });
// WhatsApp only where the user must act at once.
const WITH_WHATSAPP = defineFlow({ steps: [step.parallel(['PUSH', 'EMAIL', 'WHATSAPP'])] });

function authAlertType(
  key: AuthAlertKey,
  flow: NotificationFlow,
  whatsapp: WhatsAppTemplate<AuthSecurityParams> | null,
): RegularNotificationType<AuthSecurityParams> {
  const copy = COPY[key];
  const body = (p: AuthSecurityParams, l: Locale) =>
    copy.body(formatTime(p.at, l), p.ip ?? UNKNOWN_IP[l], l);
  return {
    key,
    secret: false,
    settingsCategory: null,
    critical: true,
    flow,
    digest: null,
    inAppCopy: (p) => ({
      title: localized((l) => copy.subject[l]),
      body: localized((l) => body(p, l)),
      data: { path: p.accountPath },
    }),
    outsideCopy: (p, channel, locale) => ({
      subject: copy.subject[locale],
      body:
        channel === 'WHATSAPP' && whatsapp
          ? renderTemplate(whatsapp.body[locale], whatsapp.variables(p, locale))
          : body(p, locale),
    }),
  };
}

export const authLoginType = authAlertType('AUTH_LOGIN', IN_APP_ONLY, null);
export const authPasswordResetType = authAlertType(
  'AUTH_PASSWORD_RESET',
  WITH_WHATSAPP,
  passwordResetWhatsApp,
);
export const authNewDeviceType = authAlertType('AUTH_NEW_DEVICE', WITH_WHATSAPP, newDeviceWhatsApp);
export const authAccountLockedType = authAlertType('AUTH_ACCOUNT_LOCKED', BASE_FLOW, null);
export const authSessionRevokedType = authAlertType('AUTH_SESSION_REVOKED', BASE_FLOW, null);
