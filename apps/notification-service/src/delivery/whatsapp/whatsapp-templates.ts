import { approvalRequestedWhatsApp, approvalResolvedWhatsApp } from '../../types/approval.types.ts';
import { attendanceAbsentWhatsApp } from '../../types/attendance-absent.type.ts';
import {
  authNewDeviceWhatsApp,
  authPasswordResetWhatsApp,
} from '../../types/auth-security.types.ts';
import type { RegularDigest, RegularMessage } from '../../types/compose.ts';
import { feeOverdueWhatsApp, feeReminderWhatsApp } from '../../types/fee.types.ts';
import type { Locale } from '../../types/notification-type.ts';
import type {
  RegularParamsMap,
  RegularTypeKey,
  SecretParamsMap,
  SecretPayload,
  SecretTypeKey,
} from '../../types/registry.ts';
import { signInCodeWhatsApp } from '../../types/secret.types.ts';
import {
  type CodeTemplate,
  type TemplateSend,
  toCodeTemplateSend,
  toTemplateSend,
  type WhatsAppTemplate,
} from './whatsapp-template.ts';

export interface TypeTemplates<P> {
  single: WhatsAppTemplate<P>;
  /** Present exactly when the type has a digest: one summary for several items. */
  digest?: WhatsAppTemplate<readonly P[]>;
}

/** The approved template of every regular type that may send on WhatsApp. */
export const WHATSAPP_TEMPLATES: {
  [K in RegularTypeKey]?: TypeTemplates<RegularParamsMap[K]>;
} = {
  ATTENDANCE_ABSENT: attendanceAbsentWhatsApp,
  FEE_OVERDUE: feeOverdueWhatsApp,
  FEE_REMINDER: feeReminderWhatsApp,
  APPROVAL_REQUESTED: approvalRequestedWhatsApp,
  APPROVAL_RESOLVED: approvalResolvedWhatsApp,
  AUTH_PASSWORD_RESET: authPasswordResetWhatsApp,
  AUTH_NEW_DEVICE: authNewDeviceWhatsApp,
};

/** The authentication template of every secret type that may send on WhatsApp. */
export const SECRET_WHATSAPP_TEMPLATES: {
  [K in SecretTypeKey]?: CodeTemplate<SecretParamsMap[K]>;
} = {
  SIGN_IN_CODE: signInCodeWhatsApp,
};

/** null when the secret type has no template. */
export function whatsappTemplateForSecret(
  message: SecretPayload,
  locale: Locale,
): TemplateSend | null {
  switch (message.type) {
    case 'SIGN_IN_CODE':
      return toCodeTemplateSend(signInCodeWhatsApp, message.params, locale);
    case 'EMAIL_VERIFICATION':
    case 'IMPERSONATION_OTP':
    case 'USER_WELCOME':
      return null;
  }
}

/** null when the type has no approved template. */
export function whatsappTemplateFor<K extends RegularTypeKey>(
  message: RegularMessage<K>,
  locale: Locale,
): TemplateSend | null {
  const templates = WHATSAPP_TEMPLATES[message.type];
  return templates ? toTemplateSend(templates.single, message.params, locale) : null;
}

/** A digest of one item uses the single template; of several, the digest template. null when none. */
export function whatsappDigestTemplateFor<K extends RegularTypeKey>(
  digest: RegularDigest<K>,
  locale: Locale,
): TemplateSend | null {
  const templates = WHATSAPP_TEMPLATES[digest.type];
  if (!templates) return null;
  const [first] = digest.items;
  if (digest.items.length === 1 && first) return toTemplateSend(templates.single, first, locale);
  return templates.digest ? toTemplateSend(templates.digest, digest.items, locale) : null;
}
