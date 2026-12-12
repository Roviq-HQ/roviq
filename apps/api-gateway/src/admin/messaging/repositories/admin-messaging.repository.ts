import type { MessagingSenderStatus, PlatformContext } from '@roviq/common-types';
import type {
  MessagingAccountEventRecord,
  MessagingDeliveryHealthRecord,
  MessagingSenderRecord,
  MessagingTemplateRecord,
  RegisterMessagingSenderData,
  RegisterMessagingSenderResult,
  SmsUsageRecord,
  UpdateMessagingSenderData,
  WhatsAppUsageRecord,
} from './types.ts';

export abstract class AdminMessagingRepository {
  /** Every live sender, the platform's first. */
  abstract list(ctx: PlatformContext): Promise<MessagingSenderRecord[]>;
  abstract findById(ctx: PlatformContext, id: string): Promise<MessagingSenderRecord | null>;
  /** Writes the sender and its encrypted token together; a unique index decides a duplicate. */
  abstract register(
    ctx: PlatformContext,
    data: RegisterMessagingSenderData,
  ): Promise<RegisterMessagingSenderResult>;
  /** Of `providerNumberIds`, those a live WhatsApp sender already sends from. */
  abstract registeredNumberIds(
    ctx: PlatformContext,
    providerNumberIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /** Null when the sender is missing or deleted. */
  abstract update(
    ctx: PlatformContext,
    id: string,
    data: UpdateMessagingSenderData,
  ): Promise<MessagingSenderRecord | null>;
  /** Replaces (or first stores) the encrypted token. Null when the sender is missing or deleted. */
  abstract replaceToken(
    ctx: PlatformContext,
    id: string,
    accessTokenEncrypted: Buffer,
  ): Promise<MessagingSenderRecord | null>;
  /** Null when the sender is missing, deleted, or no longer in status `from`. */
  abstract setStatus(
    ctx: PlatformContext,
    id: string,
    from: MessagingSenderStatus,
    to: MessagingSenderStatus,
  ): Promise<MessagingSenderRecord | null>;
  /** Soft-deletes the sender and hard-deletes its token. False when it is missing or deleted. */
  abstract delete(ctx: PlatformContext, id: string): Promise<boolean>;
  /**
   * SENT WhatsApp deliveries in calendar month `month` (YYYY-MM, India time), per institute and
   * category; delivery canary rows are not usage.
   */
  abstract whatsAppUsage(ctx: PlatformContext, month: string): Promise<WhatsAppUsageRecord[]>;
  /**
   * SENT SMS deliveries in calendar month `month` (YYYY-MM, India time), per institute and type;
   * delivery canary rows are not usage.
   */
  abstract smsUsage(ctx: PlatformContext, month: string): Promise<SmsUsageRecord[]>;

  /** The sender's stored token, encrypted; null when the sender is gone. Never returned by the API. */
  abstract findTokenEncrypted(ctx: PlatformContext, id: string): Promise<Buffer | null>;

  /**
   * Per live sender, the newest event of its account that alerts, else the newest one (ROV-334).
   * An event about another sender's number is left out.
   */
  abstract latestAccountEvents(
    ctx: PlatformContext,
    senderIds: readonly string[],
  ): Promise<MessagingAccountEventRecord[]>;

  /**
   * Per sender: the WhatsApp messages of the last 24 hours the provider took and never reported
   * on, its last reported failure, and the last delivery check of each template category (#689).
   * A sender with nothing to show is absent.
   */
  abstract deliveryHealth(
    ctx: PlatformContext,
    senderIds: readonly string[],
    now: Date,
  ): Promise<MessagingDeliveryHealthRecord[]>;

  /** The template rows of one provider account (ROV-333), by name then language. */
  abstract listTemplates(
    ctx: PlatformContext,
    providerAccountId: string,
  ): Promise<MessagingTemplateRecord[]>;
}
