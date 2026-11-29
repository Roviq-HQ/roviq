import { DEFAULT_OFFER_VALIDITY_DAYS, MAX_OFFER_VALIDITY_DAYS } from '@roviq/common-types';
import { addDays, formatISO } from 'date-fns';

const isoDay = (date: Date) => formatISO(date, { representation: 'date' });

/** The days an offer deadline may fall on. The server checks them again in the institute's timezone. */
export function offerDeadlineRange() {
  const today = new Date();
  return {
    min: isoDay(today),
    max: isoDay(addDays(today, MAX_OFFER_VALIDITY_DAYS)),
    suggested: isoDay(addDays(today, DEFAULT_OFFER_VALIDITY_DAYS)),
  };
}

/** True until the deadline has passed; an offer made without one stays open. */
export function isOfferOpen(offerExpiresAt: string | null): boolean {
  return offerExpiresAt === null || new Date(offerExpiresAt).getTime() > Date.now();
}

/** The stored deadline as the date input's value. */
export function offerDeadlineDay(offerExpiresAt: string): string {
  return isoDay(new Date(offerExpiresAt));
}
