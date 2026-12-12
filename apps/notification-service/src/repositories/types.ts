import type {
  MessageTemplateCategory,
  MessagingSenderStatus,
  NotificationChannel,
  NotificationSkipReason,
  NotificationTypeKey,
} from '@roviq/common-types';
import type { DeferReason } from '../delivery/channel-gate.ts';

export interface NotificationConfigRecord {
  inAppEnabled: boolean;
  whatsappEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
  digestEnabled: boolean;
  digestCron: string | null;
}

export interface SubscriptionDetails {
  subscriptionId: string;
  instituteId: string;
  instituteName: string;
  planName: string;
  planAmount: number;
  planCurrency: string;
  /** True while the subscription gives the institute its plan (ACTIVE or TRIALING). */
  isLive: boolean;
}

export interface UserIdRecord {
  id: string;
}

/** Where a notification belongs; mirrors the scope CHECK on both notification tables. */
export type Audience =
  | { scope: 'institute'; tenantId: string; resellerId: null }
  | { scope: 'reseller'; tenantId: null; resellerId: string }
  | { scope: 'platform'; tenantId: null; resellerId: null };

export interface Recipient {
  userId: string;
  /** Membership the in-app row is shown in; null shows it in every membership. */
  membershipId: string | null;
}

/** A guardian linked to a student, with what places them in the alert order. */
export interface GuardianRecord extends Recipient {
  isStaff: boolean;
  isPrimaryContact: boolean;
}

/** Who hears that a section reached its optimal strength, and the names the copy needs. */
export interface SectionCapacityAudience {
  sectionName: Record<string, string>;
  standardId: string;
  standardName: Record<string, string>;
  /** The active class teacher; else the institute's active academic coordinators. */
  recipients: Recipient[];
  via: 'CLASS_TEACHER' | 'ACADEMIC_COORDINATORS';
}

export interface MembershipRecord {
  userId: string;
  isStudent: boolean;
}

export interface ContactRecord {
  email: string;
  /** Primary phone with country code, e.g. '+919876543210'. */
  phone: string | null;
  preferredLocale: string | null;
}

export interface InAppRow {
  audience: Audience;
  recipient: Recipient;
  type: NotificationTypeKey;
  title: Record<string, string>;
  body: Record<string, string>;
  data: Record<string, string | number | null>;
  dedupeKey: string;
  /** The flow workflow that walks this notification; null when none does (a digest). */
  flowId: string | null;
}

export interface SenderUsageQuery {
  senderId: string;
  /** Institutes whose messages were sent or refused since the last check. */
  instituteIds: string[];
  since: Date;
  /** The calendar day in India, `YYYY-MM-DD`. */
  day: string;
}

export interface ReachedUsageLevel {
  /** The institute whose share was reached; null for the sender's own limit. */
  instituteId: string | null;
  threshold: number;
  sent: number;
  cap: number;
}

export interface UsageLevelRef {
  senderId: string;
  instituteId: string | null;
  day: string;
  threshold: number;
}

export interface SenderUsageDetails {
  displayNumber: string;
  /** The institute the sender belongs to; null for the platform's. */
  owner: Record<string, string> | null;
  shareOf: Record<string, string> | null;
}

/** The sender and template a WhatsApp attempt went through; stored on its delivery row. */
export interface DeliveryRoute {
  senderId: string;
  templateCategory: MessageTemplateCategory | null;
}

export type DeliveryOutcome =
  | { status: 'SENT'; provider: string; providerMessageId: string | null; route?: DeliveryRoute }
  | {
      status: 'FAILED';
      provider: string;
      errorCode: string;
      /** False when trying again cannot help (a refused template, a number not on WhatsApp). */
      retryable: boolean;
      route?: DeliveryRoute;
    }
  | { status: 'SKIPPED'; provider: string | null; skipReason: NotificationSkipReason };

/** A sender with its encrypted access token. Never leaves the notification service. */
export interface MessagingSenderRecord {
  id: string;
  scope: string;
  tenantId: string | null;
  status: MessagingSenderStatus;
  providerNumberId: string;
  /** The provider account the number belongs to; null for a sender registered before ROV-333. */
  providerAccountId: string | null;
  dailyCap: number;
  instituteDailyCap: number | null;
  /** What the provider allows in 24 hours; null when it said unlimited or nothing (ROV-334). */
  providerDailyLimit: number | null;
  /** Messages the sender may hand the provider per second, over every instance. */
  messagesPerSecond: number;
  accessTokenEncrypted: Buffer;
}

export interface SenderStateRecord {
  id: string;
  channel: NotificationChannel;
  provider: string;
  status: MessagingSenderStatus;
}

export interface SenderSentCounts {
  total: number;
  forTenant: number;
}

export interface DeliveryRow {
  audience: Audience;
  notificationId: string | null;
  recipientUserId: string;
  type: NotificationTypeKey;
  channel: NotificationChannel;
  attempt: number;
  outcome: DeliveryOutcome;
  /** The workflow whose arrival a report of this row signals; null for none. */
  flowId: string | null;
}

/** A message held for later (quiet hours, a full or slowed sender, a paused provider). */
export interface DeferralRow extends Omit<DeliveryRow, 'outcome'> {
  reason: DeferReason;
}

/** Who an inbound event is about: a phone number, the provider's user id, or both. */
export interface InboundPerson {
  phone: string | null;
  providerUserId: string | null;
}

export interface ReceiptInput {
  senderId: string;
  /** Unique per report: the message id and the reported status. */
  eventId: string;
  providerMessageId: string;
  /** READ appends a READ row, and a DELIVERED row first when no delivery report came before it. */
  status: 'DELIVERED' | 'READ' | 'FAILED';
  /** Set for FAILED. */
  errorCode: string | null;
  person: InboundPerson;
}

/** A message of a flow confirmed delivered: the flow's workflow is told. */
export interface FlowArrivalRecord {
  flowId: string;
  recipientUserId: string;
  channel: NotificationChannel;
}

/** A report row a call appended: what the delivery metric counts. */
export interface WrittenDelivery {
  channel: NotificationChannel;
  status: 'DELIVERED' | 'READ' | 'FAILED';
  provider: string | null;
  errorCode: string | null;
  /** The notification type and template category of the message the report is about. */
  type: string;
  templateCategory: string | null;
}

/**
 * `recorded`: a row was appended (or a read report found one already there); `arrival` is set
 * when the appended row is a DELIVERED one of a flow. `duplicate`: handled before.
 * `unknown_message`: no such message was sent; nothing is written.
 */
export type ReceiptResult =
  | { kind: 'recorded'; arrival: FlowArrivalRecord | null; written: WrittenDelivery[] }
  | { kind: 'duplicate' }
  | { kind: 'unknown_message' };

/** A delivery report from a provider that has no sender rows (SMS). */
export interface ProviderReceipt {
  provider: string;
  providerMessageId: string;
  status: 'DELIVERED' | 'FAILED';
  /** Set for FAILED. */
  errorCode: string | null;
}
