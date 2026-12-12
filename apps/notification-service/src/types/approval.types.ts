import { MessageTemplateCategory } from '@roviq/common-types';
import { buttonPathOf, clipVariable } from '../delivery/whatsapp/template-variables.ts';
import {
  cleanVariable,
  renderTemplate,
  type WhatsAppTemplate,
} from '../delivery/whatsapp/whatsapp-template.ts';
import type { TypeTemplates } from '../delivery/whatsapp/whatsapp-templates.ts';
import { defineFlow, step } from './flow.ts';
import { type Locale, localized, type RegularNotificationType } from './notification-type.ts';

export interface ApprovalRequestedParams {
  approvalType: string;
  requesterName: string;
  summary: string;
  entityId: string;
}

export interface ApprovalResolvedParams {
  approvalType: string;
  status: 'APPROVED' | 'REJECTED';
  reviewerName: string;
  remarks: string | null;
}

function approvalPath(approvalType: string): string {
  return approvalType === 'LEAVE' ? '/institute/leave' : '/institute/dashboard';
}

/** The request type as the reader says it; a raw code such as `FEE_WAIVER` reads machine-made. */
const APPROVAL_KINDS: Record<string, Record<Locale, string>> = {
  LEAVE: { en: 'leave', hi: 'छुट्टी' },
  FEE_WAIVER: { en: 'fee waiver', hi: 'फ़ीस छूट' },
  ENROLLMENT: { en: 'enrollment', hi: 'एनरोलमेंट' },
};
const ANY_KIND: Record<Locale, string> = { en: 'approval', hi: 'अप्रूवल' };

function approvalKind(approvalType: string, locale: Locale): string {
  return (APPROVAL_KINDS[approvalType.trim().toUpperCase()] ?? ANY_KIND)[locale];
}

const VIEW_REQUEST: Record<Locale, string> = { en: 'View request', hi: 'रिक्वेस्ट देखें' };

const FREE_TEXT_MAX = 200;
const NONE: Record<Locale, string> = { en: 'none', hi: 'कोई नहीं' };

/** The approved body closes the sentence itself. */
function freeText(value: string | null, locale: Locale): string {
  return clipVariable((value ?? '').trim().replace(/[.।]+$/, ''), FREE_TEXT_MAX, NONE[locale]);
}

const requestedWhatsApp: WhatsAppTemplate<ApprovalRequestedParams> = {
  // v3: the provider filed v2 as marketing; v3 is about the reader's one request, in everyday Hindi.
  name: 'approval_requested_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Request for your decision: {{1}} has sent a new {{2}} request. Summary: {{3}}. Please approve or reject it.',
    hi: 'आपके फ़ैसले के लिए रिक्वेस्ट: {{1}} ने नई {{2}} रिक्वेस्ट भेजी है। डिटेल: {{3}}। कृपया इसे अप्रूव या रिजेक्ट करें।',
  },
  variables: (p, locale) => [
    cleanVariable(p.requesterName, locale === 'hi' ? 'एक मेंबर' : 'a member'),
    approvalKind(p.approvalType, locale),
    freeText(p.summary, locale),
  ],
  buttonPath: (p) => buttonPathOf(approvalPath(p.approvalType)),
  buttonLabel: VIEW_REQUEST,
  example: {
    approvalType: 'LEAVE',
    requesterName: 'Meera Nair',
    summary: 'Two days of leave',
    entityId: 'leave-1',
  },
};

export const approvalRequestedWhatsApp: TypeTemplates<ApprovalRequestedParams> = {
  single: requestedWhatsApp,
};

const requestedTitle = (p: ApprovalRequestedParams, locale: Locale) =>
  locale === 'hi'
    ? `अप्रूवल चाहिए: ${approvalKind(p.approvalType, locale)} रिक्वेस्ट`
    : `Approval needed: ${approvalKind(p.approvalType, locale)} request`;

const requestedLine = (p: ApprovalRequestedParams, locale: Locale) =>
  locale === 'hi'
    ? `${p.requesterName} ने नई ${approvalKind(p.approvalType, locale)} रिक्वेस्ट भेजी है: ${p.summary}`
    : `${p.requesterName} has sent a new ${approvalKind(p.approvalType, locale)} request: ${p.summary}`;

export const approvalRequestedType: RegularNotificationType<ApprovalRequestedParams> = {
  key: 'APPROVAL_REQUESTED',
  secret: false,
  settingsCategory: 'APPROVAL',
  critical: false,
  flow: defineFlow({ steps: [step.parallel(['WHATSAPP', 'EMAIL', 'PUSH'])] }),
  digest: null,
  inAppCopy: (p) => ({
    title: localized((l) => requestedTitle(p, l)),
    body: localized((l) => requestedLine(p, l)),
    data: {
      entityId: p.entityId,
      approvalType: p.approvalType,
      path: approvalPath(p.approvalType),
    },
  }),
  outsideCopy: (p, channel, locale) => {
    if (channel === 'WHATSAPP') {
      return {
        subject: requestedTitle(p, locale),
        body: renderTemplate(
          requestedWhatsApp.body[locale],
          requestedWhatsApp.variables(p, locale),
        ),
      };
    }
    if (channel === 'PUSH') {
      return { subject: requestedTitle(p, locale), body: `${p.requesterName} — ${p.summary}` };
    }
    return { subject: requestedTitle(p, locale), body: `${requestedLine(p, locale)}.` };
  },
};

function resolvedWord(status: ApprovalResolvedParams['status'], locale: Locale): string {
  if (locale === 'hi') return status === 'APPROVED' ? 'अप्रूव' : 'रिजेक्ट';
  return status === 'APPROVED' ? 'approved' : 'rejected';
}

const resolvedTitle = (p: ApprovalResolvedParams, locale: Locale) =>
  locale === 'hi'
    ? `${approvalKind(p.approvalType, locale)} रिक्वेस्ट ${resolvedWord(p.status, locale)}`
    : `${capitalized(approvalKind(p.approvalType, locale))} request ${resolvedWord(p.status, locale)}`;

function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const resolvedWhatsApp: WhatsAppTemplate<ApprovalResolvedParams> = {
  // v3: the provider filed v2 as marketing; v3 is about the reader's one request, in everyday Hindi.
  name: 'approval_resolved_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Decision on your request: your {{1}} request was {{2}} by {{3}}. Remarks: {{4}}. The request page has the full details.',
    hi: 'आपकी रिक्वेस्ट पर फ़ैसला: आपकी {{1}} रिक्वेस्ट {{2}} हो गई है, फ़ैसला {{3}} ने लिया। रिमार्क: {{4}}। पूरी डिटेल रिक्वेस्ट पेज पर है।',
  },
  variables: (p, locale) => [
    approvalKind(p.approvalType, locale),
    resolvedWord(p.status, locale),
    cleanVariable(p.reviewerName, locale === 'hi' ? 'रिव्यूअर' : 'the reviewer'),
    freeText(p.remarks, locale),
  ],
  buttonPath: (p) => buttonPathOf(approvalPath(p.approvalType)),
  buttonLabel: VIEW_REQUEST,
  example: {
    approvalType: 'LEAVE',
    status: 'APPROVED',
    reviewerName: 'Rahul Verma',
    remarks: 'Both days approved as asked',
  },
};

export const approvalResolvedWhatsApp: TypeTemplates<ApprovalResolvedParams> = {
  single: resolvedWhatsApp,
};

function resolvedLine(p: ApprovalResolvedParams, locale: Locale): string {
  const word = resolvedWord(p.status, locale);
  if (locale === 'hi') {
    const remarks = p.remarks ? ` रिमार्क: ${p.remarks}` : '';
    return `आपकी ${approvalKind(p.approvalType, locale)} रिक्वेस्ट ${word} हो गई है, फ़ैसला ${p.reviewerName} ने लिया।${remarks}`;
  }
  const remarks = p.remarks ? ` Remarks: ${p.remarks}` : '';
  return `Your ${approvalKind(p.approvalType, locale)} request was ${word} by ${p.reviewerName}.${remarks}`;
}

export const approvalResolvedType: RegularNotificationType<ApprovalResolvedParams> = {
  key: 'APPROVAL_RESOLVED',
  secret: false,
  settingsCategory: 'APPROVAL',
  critical: false,
  flow: defineFlow({ steps: [step.parallel(['WHATSAPP', 'EMAIL', 'PUSH'])] }),
  digest: null,
  inAppCopy: (p) => ({
    title: localized((l) => resolvedTitle(p, l)),
    body: localized((l) => resolvedLine(p, l)),
    data: { approvalType: p.approvalType, status: p.status, path: approvalPath(p.approvalType) },
  }),
  outsideCopy: (p, channel, locale) => ({
    subject: resolvedTitle(p, locale),
    body:
      channel === 'WHATSAPP'
        ? renderTemplate(resolvedWhatsApp.body[locale], resolvedWhatsApp.variables(p, locale))
        : resolvedLine(p, locale),
  }),
};
