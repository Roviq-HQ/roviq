/**
 * SubscriptionLapseWorkflow — daily (schedule `billing-subscription-lapse-cron`)
 *
 * 1. Ends the cancellations asked for at period end whose period is over.
 * 2. Warns the institutes whose grace ends within a week.
 * 3. Suspends the institutes whose last subscription ended more than the grace ago.
 * 4. Lifts billing suspensions of institutes that are covered again (repairs a missed event).
 */
import { proxyActivities } from '@temporalio/workflow';
import type { SubscriptionLapseActivities } from './subscription-lapse.activities.ts';

const {
  endScheduledCancellations,
  warnBeforeSuspension,
  suspendLapsedInstitutes,
  liftCoveredSuspensions,
} = proxyActivities<SubscriptionLapseActivities>({
  startToCloseTimeout: '10 minutes',
  retry: { maximumAttempts: 3, initialInterval: '2 minutes', backoffCoefficient: 2 },
});

export async function subscriptionLapseWorkflow() {
  const cancelled = await endScheduledCancellations();
  const warned = await warnBeforeSuspension();
  const lapse = await suspendLapsedInstitutes();
  const lifted = await liftCoveredSuspensions();
  return { cancelled, warned, ...lapse, lifted };
}
