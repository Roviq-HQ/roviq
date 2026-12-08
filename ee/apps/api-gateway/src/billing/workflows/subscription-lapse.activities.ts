import type { SubscriptionLapseService } from '../lapse/subscription-lapse.service.ts';

export interface SubscriptionLapseActivities {
  /** Cancellations asked for at period end whose period is over; returns how many ended. */
  endScheduledCancellations(): Promise<number>;
  /** Warns the institutes billing is about to suspend; returns how many. */
  warnBeforeSuspension(): Promise<number>;
  suspendLapsedInstitutes(): Promise<{ handled: number; suspended: number }>;
  /** Lifts billing suspensions of institutes that are covered again; returns how many. */
  liftCoveredSuspensions(): Promise<number>;
}

export function createSubscriptionLapseActivities(
  lapse: SubscriptionLapseService,
): SubscriptionLapseActivities {
  return {
    endScheduledCancellations: () => lapse.endScheduledCancellations(),
    warnBeforeSuspension: () => lapse.warnBeforeSuspension(),
    suspendLapsedInstitutes: () => lapse.suspendLapsedInstitutes(),
    liftCoveredSuspensions: () => lapse.liftCoveredSuspensions(),
  };
}
