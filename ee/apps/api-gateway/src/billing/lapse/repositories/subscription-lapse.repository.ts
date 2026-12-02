import type { SubscriptionStatus } from '@roviq/common-types';

/** A subscription as billing's suspension rules need it. */
export interface LapseSubscription {
  id: string;
  tenantId: string;
  resellerId: string;
  status: SubscriptionStatus;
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
   * ended by `now`; each ends at its period end (or trial end).
   */
  abstract endScheduledCancellations(now: Date): Promise<LapseSubscription[]>;
  /** Ended subscriptions whose grace ended by `graceEndedBy` and that billing has not handled. */
  abstract findGraceEnded(graceEndedBy: Date, limit: number): Promise<LapseSubscription[]>;
  abstract markGraceHandled(id: string, at: Date): Promise<void>;
}
