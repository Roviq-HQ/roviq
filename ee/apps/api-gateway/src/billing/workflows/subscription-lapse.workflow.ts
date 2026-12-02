/**
 * SubscriptionLapseWorkflow — daily (schedule `billing-subscription-lapse-cron`)
 *
 * 1. Ends the cancellations asked for at period end whose period is over.
 * 2. Suspends the institutes whose last subscription ended more than the grace ago.
 * 3. Lifts billing suspensions of institutes that are covered again (repairs a missed event).
 */
import { proxyActivities } from '@temporalio/workflow';
import type { SubscriptionLapseActivities } from './subscription-lapse.activities';

const { endScheduledCancellations, suspendLapsedInstitutes, liftCoveredSuspensions } =
  proxyActivities<SubscriptionLapseActivities>({
    startToCloseTimeout: '10 minutes',
    retry: { maximumAttempts: 3, initialInterval: '2 minutes', backoffCoefficient: 2 },
  });

export async function subscriptionLapseWorkflow() {
  const cancelled = await endScheduledCancellations();
  const lapse = await suspendLapsedInstitutes();
  const lifted = await liftCoveredSuspensions();
  return { cancelled, ...lapse, lifted };
}
