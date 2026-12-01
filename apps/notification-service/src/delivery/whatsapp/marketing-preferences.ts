import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { WebhookChange } from './webhook-changes';
import { toPhone } from './webhook-payload';

export const PREFERENCES_FIELD = 'user_preferences';

/** A person stopped, or resumed, marketing messages from one number (ROV-334). */
export interface MarketingPreference {
  providerNumberId: string;
  /** Hash of the choice; names nobody. */
  eventId: string;
  phone: string | null;
  providerUserId: string | null;
  action: 'STOP' | 'START';
  /** When the person chose; null when the event carried no time. */
  at: Date | null;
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
  timestamp: z.coerce.number().positive().optional().catch(undefined),
});

/** Anything not understood is dropped, never thrown on. */
export function parseMarketingPreferences(
  changes: readonly WebhookChange[],
): MarketingPreference[] {
  return changes.flatMap(({ field, value }) => {
    if (field !== PREFERENCES_FIELD) return [];
    const parsed = valueSchema.safeParse(value);
    if (!parsed.success) return [];
    const { phone_number_id: providerNumberId } = parsed.data.metadata;
    return parsed.data.user_preferences.flatMap((raw) => {
      const preference = preferenceSchema.safeParse(raw);
      if (!preference.success) return [];
      const { wa_id, user_id, value: choice, timestamp } = preference.data;
      const phone = toPhone(wa_id);
      const providerUserId = user_id ?? null;
      if (phone === null && providerUserId === null) return [];
      const eventId = createHash('sha256')
        .update(JSON.stringify([PREFERENCES_FIELD, wa_id, user_id, choice, timestamp]))
        .digest('hex');
      return [
        {
          providerNumberId,
          eventId,
          phone,
          providerUserId,
          action: choice === 'stop' ? ('STOP' as const) : ('START' as const),
          at: timestamp === undefined ? null : new Date(timestamp * 1000),
        },
      ];
    });
  });
}
