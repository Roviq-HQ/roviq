import {
  MESSAGE_TEMPLATE_CATEGORY_VALUES,
  UNCONFIRMED_AUTHENTICATION_AFTER_MS,
  UNCONFIRMED_OTHER_AFTER_MS,
  UNCONFIRMED_WINDOW_MS,
} from '@roviq/common-types';
import type {
  UnconfirmedCount,
  UnconfirmedWindow,
} from '../../repositories/delivery-stats.repository.ts';

/** The label of a row sent without a template. */
export const NO_CATEGORY = 'none';

export function unconfirmedWindow(now: Date): UnconfirmedWindow {
  const at = now.getTime();
  return {
    since: new Date(at - UNCONFIRMED_WINDOW_MS),
    authenticationBefore: new Date(at - UNCONFIRMED_AUTHENTICATION_AFTER_MS),
    otherBefore: new Date(at - UNCONFIRMED_OTHER_AFTER_MS),
  };
}

/**
 * Counts per template category over every sender. Every category is reported, 0 included, so a
 * rule on the gauge clears on the next reading; the sender is not a label.
 */
export function unconfirmedReadings(
  counts: readonly UnconfirmedCount[],
): Array<{ category: string; count: number }> {
  const categories: string[] = [...MESSAGE_TEMPLATE_CATEGORY_VALUES, NO_CATEGORY];
  return categories.map((category) => ({
    category,
    count: counts.reduce(
      (sum, row) => ((row.category ?? NO_CATEGORY) === category ? sum + row.count : sum),
      0,
    ),
  }));
}

/** The India calendar day an alert belongs to: one alert per sender and category on each. */
export function alertDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
}
