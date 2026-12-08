import { createHash } from 'node:crypto';
import { z } from 'zod';
import { notAfter, toDate, type WebhookChange } from './webhook-changes.ts';
import { toPhone } from './webhook-payload.ts';

export const PREFERENCES_FIELD = 'user_preferences';

/** A person stopped, or resumed, marketing messages from one number (ROV-334). */
export interface MarketingPreference {
  providerNumberId: string;
  /** Hash of the choice and its time; names nobody. Null for a choice without a usable time. */
  eventId: string | null;
  phone: string | null;
  providerUserId: string | null;
  action: 'STOP' | 'START';
  /** When the person chose, never after it arrived; the arrival when no usable time came. */
  at: Date;
}

const valueSchema = z.looseObject({
  metadata: z.looseObject({ phone_number_id: z.string().min(1) }),
  user_preferences: z.array(z.unknown()),
});

const preferenceSchema = z.looseObject({
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
  category: z.literal('marketing_messages'),
  value: z.enum(['stop', 'resume']),
  timestamp: z
    .union([z.number(), z.string().regex(/^\d{1,15}$/)])
    .transform((raw) => toDate(Number(raw)))
    .nullish()
    .catch(null),
});

/** Never throws. `unparsed`: how many choices, or changes holding them, could not be read. */
export function parseMarketingPreferences(changes: readonly WebhookChange[]): {
  preferences: MarketingPreference[];
  unparsed: number;
} {
  const preferences: MarketingPreference[] = [];
  let unparsed = 0;
  for (const { field, value, receivedAt } of changes) {
    if (field !== PREFERENCES_FIELD) continue;
    const parsed = valueSchema.safeParse(value);
    if (!parsed.success) {
      unparsed += 1;
      continue;
    }
    for (const raw of parsed.data.user_preferences) {
      const preference = preferenceOf(raw, parsed.data.metadata.phone_number_id, receivedAt);
      if (preference === null) unparsed += 1;
      else preferences.push(preference);
    }
  }
  return { preferences, unparsed };
}

function preferenceOf(
  raw: unknown,
  providerNumberId: string,
  receivedAt: Date,
): MarketingPreference | null {
  const preference = preferenceSchema.safeParse(raw);
  if (!preference.success) return null;
  const { wa_id, user_id, value: choice, timestamp: chosenAt } = preference.data;
  const phone = toPhone(wa_id);
  const providerUserId = user_id ?? null;
  if (phone === null && providerUserId === null) return null;
  return {
    providerNumberId,
    eventId: chosenAt
      ? createHash('sha256')
          .update(JSON.stringify([PREFERENCES_FIELD, wa_id, user_id, choice, chosenAt.getTime()]))
          .digest('hex')
      : null,
    phone,
    providerUserId,
    action: choice === 'stop' ? 'STOP' : 'START',
    at: chosenAt ? notAfter(chosenAt, receivedAt) : receivedAt,
  };
}
