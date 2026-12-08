/**
 * Expires admission offers past their deadline (ROV-270). Task queue: the admission one. Started
 * by the `admission-offer-expiry` schedule, never by a request.
 */
import { proxyActivities } from '@temporalio/workflow';
import type { OfferExpirySummary } from '../offer-expiry.ts';
import type { OfferExpiryActivities } from './offer-expiry.activities.ts';

const { expireOffers } = proxyActivities<OfferExpiryActivities>({
  startToCloseTimeout: '5 minutes',
  retry: { maximumAttempts: 3 },
});

export async function expireAdmissionOffers(): Promise<OfferExpirySummary> {
  return expireOffers();
}
