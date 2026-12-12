import type { NotificationTypeKey } from '@roviq/common-types';
import type { ApprovalRequestedParams, ApprovalResolvedParams } from './approval.types.ts';
import { approvalRequestedType, approvalResolvedType } from './approval.types.ts';
import type { AttendanceAbsentParams } from './attendance-absent.type.ts';
import { attendanceAbsentType } from './attendance-absent.type.ts';
import type { AuthSecurityParams } from './auth-security.types.ts';
import {
  authAccountLockedType,
  authLoginType,
  authNewDeviceType,
  authPasswordResetType,
  authSessionRevokedType,
} from './auth-security.types.ts';
import type { BillingEventParams } from './billing-event.type.ts';
import { billingEventType } from './billing-event.type.ts';
import type { DeliveryCanaryParams } from './delivery-canary.type.ts';
import { deliveryCanaryType } from './delivery-canary.type.ts';
import type { FeeOverdueParams, FeeReminderParams } from './fee.types.ts';
import { feeOverdueType, feeReminderType } from './fee.types.ts';
import type { LeaveDecidedParams } from './leave-decided.type.ts';
import { leaveDecidedType } from './leave-decided.type.ts';
import type { MessagingDeliveriesUnconfirmedParams } from './messaging-deliveries-unconfirmed.type.ts';
import { messagingDeliveriesUnconfirmedType } from './messaging-deliveries-unconfirmed.type.ts';
import type { MessagingSenderUsageParams } from './messaging-sender-usage.type.ts';
import { messagingSenderUsageType } from './messaging-sender-usage.type.ts';
import type {
  PlatformNotificationType,
  RegularNotificationType,
  SecretNotificationType,
} from './notification-type.ts';
import type { ResellerDeletedParams } from './reseller-deleted.type.ts';
import { resellerDeletedType } from './reseller-deleted.type.ts';
import type {
  EmailVerificationParams,
  ImpersonationOtpParams,
  SignInCodeParams,
  UserWelcomeParams,
} from './secret.types.ts';
import {
  emailVerificationType,
  impersonationOtpType,
  signInCodeType,
  userWelcomeType,
} from './secret.types.ts';
import type { SectionCapacityWarningParams } from './section-capacity.type.ts';
import { sectionCapacityWarningType } from './section-capacity.type.ts';

/** Params each type's copy is composed from. Secret params never leave the listener call. */
export interface SecretParamsMap {
  EMAIL_VERIFICATION: EmailVerificationParams;
  IMPERSONATION_OTP: ImpersonationOtpParams;
  SIGN_IN_CODE: SignInCodeParams;
  USER_WELCOME: UserWelcomeParams;
}

export interface RegularParamsMap {
  ATTENDANCE_ABSENT: AttendanceAbsentParams;
  FEE_OVERDUE: FeeOverdueParams;
  FEE_REMINDER: FeeReminderParams;
  LEAVE_DECIDED: LeaveDecidedParams;
  APPROVAL_REQUESTED: ApprovalRequestedParams;
  APPROVAL_RESOLVED: ApprovalResolvedParams;
  AUTH_LOGIN: AuthSecurityParams;
  AUTH_PASSWORD_RESET: AuthSecurityParams;
  AUTH_NEW_DEVICE: AuthSecurityParams;
  AUTH_ACCOUNT_LOCKED: AuthSecurityParams;
  AUTH_SESSION_REVOKED: AuthSecurityParams;
  BILLING_EVENT: BillingEventParams;
  SECTION_CAPACITY_WARNING: SectionCapacityWarningParams;
  RESELLER_DELETED: ResellerDeletedParams;
  MESSAGING_SENDER_USAGE: MessagingSenderUsageParams;
  MESSAGING_DELIVERIES_UNCONFIRMED: MessagingDeliveriesUnconfirmedParams;
}

export interface PlatformParamsMap {
  DELIVERY_CANARY: DeliveryCanaryParams;
}

export type SecretTypeKey = keyof SecretParamsMap;
export type RegularTypeKey = keyof RegularParamsMap;
export type PlatformTypeKey = keyof PlatformParamsMap;

type Covered = SecretTypeKey | RegularTypeKey | PlatformTypeKey;
type MustBeEmpty<T extends never> = T;
/** Fails to compile unless the three maps cover NOTIFICATION_TYPE_VALUES exactly. */
export type RegistryCoverage = [
  MustBeEmpty<Exclude<NotificationTypeKey, Covered>>,
  MustBeEmpty<Exclude<Covered, NotificationTypeKey>>,
];

export const SECRET_TYPES: { [K in SecretTypeKey]: SecretNotificationType<SecretParamsMap[K]> } = {
  EMAIL_VERIFICATION: emailVerificationType,
  IMPERSONATION_OTP: impersonationOtpType,
  SIGN_IN_CODE: signInCodeType,
  USER_WELCOME: userWelcomeType,
};

export const PLATFORM_TYPES: {
  [K in PlatformTypeKey]: PlatformNotificationType<PlatformParamsMap[K]>;
} = {
  DELIVERY_CANARY: deliveryCanaryType,
};

export const REGULAR_TYPES: {
  [K in RegularTypeKey]: RegularNotificationType<RegularParamsMap[K]>;
} = {
  ATTENDANCE_ABSENT: attendanceAbsentType,
  FEE_OVERDUE: feeOverdueType,
  FEE_REMINDER: feeReminderType,
  LEAVE_DECIDED: leaveDecidedType,
  APPROVAL_REQUESTED: approvalRequestedType,
  APPROVAL_RESOLVED: approvalResolvedType,
  AUTH_LOGIN: authLoginType,
  AUTH_PASSWORD_RESET: authPasswordResetType,
  AUTH_NEW_DEVICE: authNewDeviceType,
  AUTH_ACCOUNT_LOCKED: authAccountLockedType,
  AUTH_SESSION_REVOKED: authSessionRevokedType,
  BILLING_EVENT: billingEventType,
  SECTION_CAPACITY_WARNING: sectionCapacityWarningType,
  RESELLER_DELETED: resellerDeletedType,
  MESSAGING_SENDER_USAGE: messagingSenderUsageType,
  MESSAGING_DELIVERIES_UNCONFIRMED: messagingDeliveriesUnconfirmedType,
};

/** A regular type's key with its params; the correlated shape every Temporal input carries. */
export type RegularPayload = {
  [K in RegularTypeKey]: { type: K; params: RegularParamsMap[K] };
}[RegularTypeKey];

export type SecretPayload = {
  [K in SecretTypeKey]: { type: K; params: SecretParamsMap[K] };
}[SecretTypeKey];
