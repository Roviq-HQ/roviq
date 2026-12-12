import type {
  MessageTemplateCategory,
  MessageTemplateStatus,
  MessagingAccountAlert,
  MessagingSenderStatus,
} from '@roviq/common-types';

/** A sender as the API returns it. The access token is deliberately not part of it. */
export interface MessagingSenderRecord {
  id: string;
  scope: 'platform' | 'institute';
  tenantId: string | null;
  providerNumberId: string;
  /** The provider account the number belongs to; templates are registered per account. */
  providerAccountId: string | null;
  displayNumber: string;
  status: MessagingSenderStatus;
  dailyCap: number;
  instituteDailyCap: number | null;
  qualityRating: string | null;
  /** What the provider allows in 24 hours; null when unlimited or not reported. */
  providerDailyLimit: number | null;
  messagesPerSecond: number;
  createdAt: Date;
  updatedAt: Date;
}

/** A number an access token may send from, found at the provider (#677). */
export interface MessagingSenderCandidate {
  providerAccountId: string;
  accountName: string | null;
  providerNumberId: string;
  displayNumber: string;
  verifiedName: string | null;
  /** A live sender with this number id exists. */
  alreadyRegistered: boolean;
}

export interface RegisterMessagingSenderData {
  /** Null registers the platform's sender. */
  tenantId: string | null;
  providerNumberId: string;
  providerAccountId: string;
  displayNumber: string;
  accessTokenEncrypted: Buffer;
  dailyCap: number;
  instituteDailyCap: number | null;
}

export type RegisterMessagingSenderResult =
  | { kind: 'ok'; sender: MessagingSenderRecord }
  | { kind: 'institute_not_found' }
  | { kind: 'sender_exists' };

export interface UpdateMessagingSenderData {
  displayNumber?: string;
  providerAccountId?: string;
  dailyCap?: number;
  /** Null clears the share limit. */
  instituteDailyCap?: number | null;
  messagesPerSecond?: number;
}

export interface WhatsAppUsageRecord {
  tenantId: string | null;
  templateCategory: MessageTemplateCategory | null;
  sentCount: number;
}

export interface SmsUsageRecord {
  tenantId: string | null;
  /** The notification type key. */
  type: string;
  sentCount: number;
}

/** The event to show for a sender. */
export interface MessagingAccountEventRecord {
  senderId: string;
  field: string;
  kind: string;
  alert: MessagingAccountAlert | null;
  receivedAt: Date;
}

/** One registered WhatsApp template of a sender's provider account, as the platform sees it. */
export interface MessagingTemplateRecord {
  name: string;
  language: string;
  status: MessageTemplateStatus;
  declaredCategory: string;
  approvedCategory: string | null;
  rejectedReason: string | null;
  quality: string | null;
  suggestedCategory: string | null;
  outOfStep: boolean;
  updatedAt: Date;
}
