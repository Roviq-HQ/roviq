import type { MessagingAccountAlert, MessagingSenderStatus } from '@roviq/common-types';
import type { AccountEvent } from '../delivery/whatsapp/account-events.ts';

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
  /** A newer event already wrote this reading of the sender: the event's own is not applied. */
  limitOutdated: boolean;
  qualityOutdated: boolean;
}

/** What an event changes; decided by the caller from the senders it read. */
export interface AccountEventDecision {
  alert: MessagingAccountAlert | null;
  blockIds: string[];
}

export interface BlockedSender {
  id: string;
  provider: string;
}

export type AccountEventResult =
  /** No live sender belongs to the account: nothing is stored. */
  | { kind: 'unknown_account' }
  /** `blocked`: senders a repeated restriction finds still BLOCKED. */
  | { kind: 'duplicate'; blocked: BlockedSender[] }
  | {
      kind: 'recorded';
      alert: MessagingAccountAlert | null;
      blocked: BlockedSender[];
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
   * locked: quality and limit of the senders it concerns (each unless a newer event, of whichever
   * field, wrote it already), and BLOCKED, as the system, for the decided ones. A late restriction
   * still blocks: an unneeded block is undone by an admin, an unwanted send is not.
   */
  abstract record(
    event: AccountEvent,
    decide: (senders: readonly AccountSenderState[]) => AccountEventDecision,
  ): Promise<AccountEventResult>;

  /** Events since `since` that alert, per alert. */
  abstract countAlertsSince(since: Date): Promise<AccountAlertCount[]>;
}
