import type { MessagingAccountAlert, MessagingSenderStatus } from '@roviq/common-types';
import type { AccountEvent } from '../delivery/whatsapp/account-events';

/** A live sender of the event's account, as it was before the event. */
export interface AccountSenderState {
  id: string;
  scope: string;
  status: MessagingSenderStatus;
  provider: string;
  dailyCap: number;
  providerDailyLimit: number | null;
  /** The event is about this number, or about the whole account. */
  concerned: boolean;
}

/** What an event changes; decided by the caller from the senders it read. */
export interface AccountEventDecision {
  alert: MessagingAccountAlert | null;
  blockIds: string[];
}

export type AccountEventResult =
  /** No live sender belongs to the account: nothing is stored. */
  | { kind: 'unknown_account' }
  | { kind: 'duplicate' }
  | {
      kind: 'recorded';
      alert: MessagingAccountAlert | null;
      blocked: Array<{ id: string; provider: string }>;
      /** Senders whose provider limit is another one now. */
      limitChanged: string[];
    };

export interface AccountAlertCount {
  alert: MessagingAccountAlert;
  count: number;
}

export abstract class MessagingAccountRepository {
  /**
   * Stores the event once and applies it in the same transaction, with the account's senders
   * locked: quality and limit of the senders it concerns (unless a newer event of the field about
   * the same number is stored already), and BLOCKED, as the system, for the decided ones.
   */
  abstract record(
    event: AccountEvent,
    decide: (senders: readonly AccountSenderState[]) => AccountEventDecision,
  ): Promise<AccountEventResult>;

  /** Events since `since` that alert, per alert. */
  abstract countAlertsSince(since: Date): Promise<AccountAlertCount[]>;
}
