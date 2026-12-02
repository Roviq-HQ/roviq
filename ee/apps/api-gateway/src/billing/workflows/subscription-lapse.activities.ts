import type { SubscriptionLapseService } from '../lapse/subscription-lapse.service';

export interface SubscriptionLapseActivities {
  /** Cancellations asked for at period end whose period is over; returns how many ended. */
  endScheduledCancellations(): Promise<number>;
  suspendLapsedInstitutes(): Promise<{ handled: number; suspended: number }>;
}

export function createSubscriptionLapseActivities(
  lapse: SubscriptionLapseService,
): SubscriptionLapseActivities {
  return {
    endScheduledCancellations: () => lapse.endScheduledCancellations(),
    suspendLapsedInstitutes: () => lapse.suspendLapsedInstitutes(),
  };
}
