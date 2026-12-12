import { MessageTemplateCategory, type NotificationChannel } from '@roviq/common-types';
import { buttonPathOf, nameList } from '../delivery/whatsapp/template-variables.ts';
import {
  cleanVariable,
  renderTemplate,
  type WhatsAppTemplate,
} from '../delivery/whatsapp/whatsapp-template.ts';
import type { TypeTemplates } from '../delivery/whatsapp/whatsapp-templates.ts';
import { formatCalendarDate } from './calendar-date.ts';
import { guardianAlertFlow } from './flow.ts';
import {
  type Locale,
  localized,
  type OutsideCopy,
  type RegularNotificationType,
} from './notification-type.ts';

export interface FeeOverdueParams {
  /** Student membership id. */
  studentId: string;
  studentName: string;
  feeId: string;
  amount: number;
  currency: string;
  dueDate: string;
  daysOverdue: number;
  feeType: string;
}

export interface FeeReminderParams {
  /** Student membership id. */
  studentId: string;
  studentName: string;
  feeId: string;
  amount: number;
  currency: string;
  dueDate: string;
  feeType: string;
  feePeriod: string;
}

const FEE_PATH = '/institute/dashboard';

const WARD: Record<Locale, string> = { en: 'your ward', hi: 'आपके बच्चे' };
const FEE_KIND: Record<Locale, string> = { en: 'general', hi: 'सामान्य' };
const VIEW_FEES: Record<Locale, string> = { en: 'View fees', hi: 'फ़ीस देखें' };
const NOT_SET: Record<Locale, string> = { en: 'not set', hi: 'उपलब्ध नहीं' };

function amountVariable(p: { amount: number; currency: string }, locale: Locale): string {
  return cleanVariable(`${p.currency} ${p.amount}`, NOT_SET[locale]);
}

/** A malformed due date is shown as stored rather than dropped. */
function dueDateVariable(dueDate: string, locale: Locale): string {
  return cleanVariable(formatCalendarDate(dueDate, locale) ?? dueDate, NOT_SET[locale]);
}

const OVERDUE_EXAMPLE: FeeOverdueParams = {
  studentId: 'membership-student-1',
  studentName: 'Aarav Sharma',
  feeId: 'fee-1',
  amount: 5000,
  currency: 'INR',
  dueDate: '2026-04-10',
  daysOverdue: 12,
  feeType: 'Tuition',
};

const overdueWhatsAppSingle: WhatsAppTemplate<FeeOverdueParams> = {
  // v3: everyday Hindi, and a last line about this fee instead of an invitation to open the app.
  name: 'fee_overdue_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Fee overdue: {{1}} has an unpaid fee ({{2}}) of {{3}} that was due on {{4}}. Please ignore this message if you have already paid.',
    hi: 'फ़ीस बकाया: {{1}} की {{2}} फ़ीस {{3}} अभी जमा नहीं हुई है, आखिरी तारीख {{4}} थी। अगर फ़ीस जमा हो चुकी है, तो इस मैसेज को अनदेखा करें।',
  },
  variables: (p, locale) => [
    cleanVariable(p.studentName, WARD[locale]),
    cleanVariable(p.feeType, FEE_KIND[locale]),
    amountVariable(p, locale),
    dueDateVariable(p.dueDate, locale),
  ],
  buttonPath: () => buttonPathOf(FEE_PATH),
  buttonLabel: VIEW_FEES,
  example: OVERDUE_EXAMPLE,
};

const overdueWhatsAppDigest: WhatsAppTemplate<readonly FeeOverdueParams[]> = {
  name: 'fee_overdue_digest_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Fee overdue summary for {{1}}: this week {{2}} fees are unpaid past their due date.',
    hi: 'बकाया फ़ीस, {{1}}: इस हफ़्ते {{2}} फ़ीस आखिरी तारीख के बाद भी जमा नहीं हुई हैं।',
  },
  variables: (items, locale) => [
    nameList(
      items.map((p) => p.studentName),
      locale === 'hi' ? 'आपका बच्चा' : 'your ward',
      locale,
    ),
    String(items.length),
  ],
  buttonPath: () => buttonPathOf(FEE_PATH),
  buttonLabel: VIEW_FEES,
  example: [OVERDUE_EXAMPLE, { ...OVERDUE_EXAMPLE, studentName: 'Diya Sharma', feeId: 'fee-2' }],
};

export const feeOverdueWhatsApp: TypeTemplates<FeeOverdueParams> = {
  single: overdueWhatsAppSingle,
  digest: overdueWhatsAppDigest,
};

const reminderWhatsApp: WhatsAppTemplate<FeeReminderParams> = {
  name: 'fee_reminder_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Fee reminder: {{1}} has a fee ({{2}}) of {{3}} for {{4}}, due on {{5}}. Please ignore this message if you have already paid.',
    hi: 'फ़ीस रिमाइंडर: {{1}} की {{2}} फ़ीस {{3}} है, जो {{4}} के लिए है और {{5}} तक जमा करनी है। अगर फ़ीस जमा हो चुकी है, तो इस मैसेज को अनदेखा करें।',
  },
  variables: (p, locale) => [
    cleanVariable(p.studentName, WARD[locale]),
    cleanVariable(p.feeType, FEE_KIND[locale]),
    amountVariable(p, locale),
    cleanVariable(p.feePeriod, locale === 'hi' ? 'वर्तमान अवधि' : 'the current period'),
    dueDateVariable(p.dueDate, locale),
  ],
  buttonPath: () => buttonPathOf(FEE_PATH),
  buttonLabel: VIEW_FEES,
  example: {
    studentId: 'membership-student-1',
    studentName: 'Aarav Sharma',
    feeId: 'fee-1',
    amount: 5000,
    currency: 'INR',
    dueDate: '2026-04-10',
    feeType: 'Tuition',
    feePeriod: 'April 2026',
  },
};

export const feeReminderWhatsApp: TypeTemplates<FeeReminderParams> = { single: reminderWhatsApp };

function overdueLine(p: FeeOverdueParams, locale: Locale): string {
  return locale === 'hi'
    ? `${p.studentName} का ${p.feeType} फ़ीस ${p.currency} ${p.amount} बकाया है।`
    : `${p.studentName} has an overdue ${p.feeType} fee of ${p.currency} ${p.amount}.`;
}

function overdueSummary(
  items: readonly FeeOverdueParams[],
  channel: NotificationChannel,
  locale: Locale,
): OutsideCopy {
  const [first] = items;
  const n = items.length;
  if (channel === 'WHATSAPP') {
    return {
      subject: locale === 'hi' ? 'फ़ीस बकाया' : 'Fee Overdue',
      body:
        n === 1 && first
          ? renderTemplate(
              overdueWhatsAppSingle.body[locale],
              overdueWhatsAppSingle.variables(first, locale),
            )
          : renderTemplate(
              overdueWhatsAppDigest.body[locale],
              overdueWhatsAppDigest.variables(items, locale),
            ),
    };
  }
  const body =
    n === 1 && first
      ? overdueLine(first, locale)
      : locale === 'hi'
        ? `इस सप्ताह बकाया फ़ीस के ${n} नोटिफ़िकेशन।`
        : `${n} overdue fee reminder(s) this week.`;
  if (channel === 'EMAIL') {
    return {
      subject: locale === 'hi' ? `फ़ीस बकाया: ${n} नोटिफ़िकेशन` : `Fee Overdue: ${n} reminder(s)`,
      body,
    };
  }
  return { subject: locale === 'hi' ? 'फ़ीस बकाया' : 'Fee Overdue', body };
}

export const feeOverdueType: RegularNotificationType<FeeOverdueParams> = {
  key: 'FEE_OVERDUE',
  secret: false,
  settingsCategory: 'FEE',
  critical: false,
  flow: guardianAlertFlow(),
  // Weekly, Monday 09:00 in the institute's timezone.
  digest: { defaultCron: '0 9 * * 1', summaryCopy: overdueSummary },
  inAppCopy: (p) => ({
    title: localized((l) => (l === 'hi' ? 'फ़ीस बकाया' : 'Fee Overdue')),
    body: localized((l) =>
      l === 'hi'
        ? `${p.studentName} का ${p.feeType} फ़ीस ${p.currency} ${p.amount} बकाया है (देय तिथि ${p.dueDate})।`
        : `${p.studentName} has an overdue ${p.feeType} fee of ${p.currency} ${p.amount} (due ${p.dueDate}).`,
    ),
    data: { feeId: p.feeId, studentId: p.studentId, path: FEE_PATH },
  }),
  outsideCopy: (p, channel, locale) => overdueSummary([p], channel, locale),
};

function reminderLine(p: FeeReminderParams, locale: Locale): string {
  return locale === 'hi'
    ? `${p.studentName} का ${p.feePeriod} का ${p.feeType} फ़ीस ${p.currency} ${p.amount} ${p.dueDate} तक देय है।`
    : `${p.studentName} has an upcoming ${p.feeType} fee of ${p.currency} ${p.amount} for ${p.feePeriod}, due ${p.dueDate}.`;
}

const reminderTitle = (locale: Locale) => (locale === 'hi' ? 'फ़ीस रिमाइंडर' : 'Fee Reminder');

export const feeReminderType: RegularNotificationType<FeeReminderParams> = {
  key: 'FEE_REMINDER',
  secret: false,
  settingsCategory: 'FEE',
  critical: false,
  flow: guardianAlertFlow(),
  digest: null,
  inAppCopy: (p) => ({
    title: localized(reminderTitle),
    body: localized((l) => reminderLine(p, l)),
    data: { feeId: p.feeId, studentId: p.studentId, path: FEE_PATH },
  }),
  outsideCopy: (p, channel, locale) => ({
    subject: reminderTitle(locale),
    body:
      channel === 'WHATSAPP'
        ? renderTemplate(reminderWhatsApp.body[locale], reminderWhatsApp.variables(p, locale))
        : reminderLine(p, locale),
  }),
};
