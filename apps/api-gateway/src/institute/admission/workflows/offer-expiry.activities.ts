import type { OfferExpiry, OfferExpirySummary } from '../offer-expiry.ts';

export function createOfferExpiryActivities(offerExpiry: OfferExpiry) {
  return {
    expireOffers(): Promise<OfferExpirySummary> {
      return offerExpiry.expireAll(new Date());
    },
  };
}

export type OfferExpiryActivities = ReturnType<typeof createOfferExpiryActivities>;
