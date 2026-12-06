import type { SubscriptionStatus } from '@roviq/common-types';

/** A subscription as billing's suspension rules need it. */
export interface LapseSubscription {
  id: string;
  tenantId: string;
  resellerId: string;
  status: SubscriptionStatus;
  endedAt: Date | null;
}

/** Where the previous page of `findGraceEnded` stopped. */
export interface GraceCursor {
  endedAt: Date;
  id: string;
}

/** Billing's reads and writes for suspending and restoring institutes; every tenant at once. */
export abstract class SubscriptionLapseRepository {
  abstract findSubscription(id: string): Promise<LapseSubscription | null>;
  /** Null when the subscription is no longer in status `from`. */
  abstract changeStatus(
    id: string,
    from: SubscriptionStatus,
    to: SubscriptionStatus,
  ): Promise<LapseSubscription | null>;
  /** Whether the institute has a subscription in one of `statuses`. */
  abstract hasSubscriptionIn(
    tenantId: string,
    statuses: readonly SubscriptionStatus[],
  ): Promise<boolean>;
  /**
   * Cancels every subscription whose cancel was asked for at period end and whose period has
   * ended by `now`; each ends at its period end, else its trial end, else when it was asked for.
   */
  abstract endScheduledCancellations(now: Date): Promise<LapseSubscription[]>;
  /**
   * Ended subscriptions whose grace ended by `graceEndedBy` and that billing has not handled,
   * oldest end first, after `after`.
   */
  abstract findGraceEnded(
    graceEndedBy: Date,
    limit: number,
    after: GraceCursor | null,
  ): Promise<LapseSubscription[]>;
  /** Whether another subscription of the institute ended after `after` (its grace still runs). */
  abstract hasEndAfter(tenantId: string, after: Date): Promise<boolean>;
  /** Institutes billing suspended that have a subscription in one of `statuses` again. */
  abstract findBillingSuspendedCovered(statuses: readonly SubscriptionStatus[]): Promise<string[]>;
  abstract markGraceHandled(id: string, at: Date): Promise<void>;
  /**
   * Ended subscriptions billing has neither handled nor warned about, that ended by `endedBy`
   * and after `endedAfter` (their grace still runs), oldest end first.
   */
  abstract findGraceEnding(
    endedAfter: Date,
    endedBy: Date,
    limit: number,
  ): Promise<LapseSubscription[]>;
  abstract markGraceWarned(id: string, at: Date): Promise<void>;
}
