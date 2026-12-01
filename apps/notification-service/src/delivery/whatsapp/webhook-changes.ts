import { z } from 'zod';

/** One change of a webhook call. Its value is read only by the handler of its field. */
export interface WebhookChange {
  /** The entry's id: the provider account, when it is one. */
  accountId: string | null;
  /** When the provider says the call was triggered. */
  time: Date | null;
  field: string | null;
  value: unknown;
}

const entrySchema = z.looseObject({
  id: z
    .union([z.string().min(1), z.number()])
    .optional()
    .catch(undefined),
  time: z.number().optional().catch(undefined),
  changes: z.array(z.unknown()).optional().catch(undefined),
});
const bodySchema = z.looseObject({ entry: z.array(z.unknown()) });
const changeSchema = z.looseObject({
  field: z.string().optional().catch(undefined),
  value: z.unknown().optional(),
});

/** Seconds, as the provider writes them, or milliseconds. */
function toDate(time: number | undefined): Date | null {
  if (time === undefined || !Number.isFinite(time) || time <= 0) return null;
  const at = new Date(time > 1e12 ? time : time * 1000);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Splits a webhook body into its changes. A part that is not understood is dropped, never thrown
 * on, and never takes another part with it: the provider adds fields without notice.
 */
export function webhookChanges(body: unknown): WebhookChange[] {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return [];
  return parsed.data.entry.flatMap((raw) => {
    const entry = entrySchema.safeParse(raw);
    if (!entry.success) return [];
    const { id, time, changes = [] } = entry.data;
    return changes.flatMap((rawChange) => {
      const change = changeSchema.safeParse(rawChange);
      if (!change.success) return [];
      return [
        {
          accountId: id === undefined ? null : String(id),
          time: toDate(time),
          field: change.data.field ?? null,
          value: change.data.value,
        },
      ];
    });
  });
}
