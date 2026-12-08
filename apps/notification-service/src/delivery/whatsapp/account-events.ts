import { createHash } from 'node:crypto';
import { MessagingAccountAlert } from '@roviq/common-types';
import { z } from 'zod';
import { notAfter, type WebhookChange } from './webhook-changes.ts';

/** The webhook fields about accounts and their numbers (ROV-334). */
export const ACCOUNT_FIELDS = [
  'phone_number_quality_update',
  'account_update',
  'account_alerts',
  'account_review_update',
  'business_status_update',
  'business_capability_update',
  'phone_number_name_update',
  'security',
] as const;
export type AccountField = (typeof ACCOUNT_FIELDS)[number];

const isAccountField = (field: string | null): field is AccountField =>
  ACCOUNT_FIELDS.some((known) => known === field);

type Detail = Record<string, string | number | string[]>;

/** A number by its digits or by the provider's id of it; null when neither can be read. */
export type NumberRef = { digits: string } | { providerNumberId: string } | null;

/** What one event makes the system do. */
interface Outcome {
  /** The provider's word for what happened. */
  kind: string;
  alert: MessagingAccountAlert | null;
  /** The account may not send: every sender of it is blocked. */
  blocks?: boolean;
  /** The one number the event is about; absent for the whole account. */
  about?: NumberRef;
  /** The number's quality now; null when a low quality ended, absent when not said. */
  quality?: string | null;
  /** Messages allowed in 24 hours; null for no limit, absent when not said. */
  dailyLimit?: number | null;
  /** Only the listed, non-personal keys of the field. */
  detail: Detail;
  /** A limit was given that cannot be read: nothing is written for it. */
  unreadableLimit?: boolean;
}

export interface AccountEvent extends Outcome {
  providerAccountId: string;
  field: AccountField;
  eventKey: string;
  /** When the provider says it happened, never after it arrived; null when it gave no time. */
  occurredAt: Date | null;
  receivedAt: Date;
}

const UNKNOWN = 'UNKNOWN';

/** One of the provider's code words, or null: free text is never kept. */
function codeOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const word = raw.trim().toUpperCase().replace(/ /g, '_');
  return /^[A-Z0-9_]{1,80}$/.test(word) ? word : null;
}

const kindOf = (raw: unknown) => codeOf(raw) ?? UNKNOWN;

const detailOf = (entries: Record<string, string | number | string[] | null | undefined>): Detail =>
  Object.fromEntries(
    Object.entries(entries).flatMap(([key, value]) =>
      value === null || value === undefined ? [] : [[key, value]],
    ),
  );

function numberOf(raw: string): NumberRef {
  const digits = raw.replace(/\D/g, '');
  return digits === '' ? null : { digits };
}

/** The largest value of a PostgreSQL integer column. */
const MAX_LIMIT = 2_147_483_647;

/**
 * `TIER_2K` → 2000, unlimited (the word, or the number -1) → null, undefined when nothing is said,
 * `unreadable` for anything else.
 */
export function dailyLimitOf(raw: unknown): number | null | undefined | 'unreadable' {
  if (raw === undefined || raw === null || raw === 'TIER_NOT_SET') return undefined;
  if (raw === -1 || raw === 'TIER_UNLIMITED') return null;
  const match = /^(?:TIER_)?(\d{1,10})(K?)$/.exec(String(codeOf(raw) ?? ''));
  const value =
    typeof raw === 'number' ? raw : Number(match?.[1]) * (match?.[2] === 'K' ? 1000 : 1);
  return Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT ? value : 'unreadable';
}

/** The first of the given fields that says anything about the limit. */
function readLimit(...given: unknown[]): Pick<Outcome, 'dailyLimit' | 'unreadableLimit'> {
  const said = given.map(dailyLimitOf).find((limit) => limit !== undefined);
  if (said === undefined) return {};
  return said === 'unreadable' ? { unreadableLimit: true } : { dailyLimit: said };
}

const text = z.string().nullish().catch(undefined);
/** Read by `dailyLimitOf`, which tells an absent limit from an unreadable one. */
const limit = z.unknown().optional();

const LOW_QUALITY: ReadonlySet<string> = new Set(['LOW', 'RED']);

const qualitySchema = z.looseObject({
  display_phone_number: z.string(),
  event: text,
  current_limit: limit,
  max_daily_conversations_per_business: limit,
  quality_rating: text,
  new_quality_score: text,
});

function qualityUpdate(v: z.infer<typeof qualitySchema>): Outcome {
  const kind = kindOf(v.event);
  // On a throughput change the old field names the throughput, not a messaging limit.
  const oldField = kind.startsWith('THROUGHPUT') ? undefined : v.current_limit;
  const rating = codeOf(v.quality_rating) ?? codeOf(v.new_quality_score);
  const quality =
    kind === 'FLAGGED' ? 'FLAGGED' : (rating ?? (kind === 'UNFLAGGED' ? null : undefined));
  return {
    kind,
    about: numberOf(v.display_phone_number),
    alert:
      kind === 'FLAGGED'
        ? MessagingAccountAlert.FLAGGED
        : rating !== null && LOW_QUALITY.has(rating)
          ? MessagingAccountAlert.QUALITY_LOW
          : kind === 'DOWNGRADE'
            ? MessagingAccountAlert.LIMIT_LOWERED
            : null,
    ...(quality === undefined ? {} : { quality }),
    ...readLimit(v.max_daily_conversations_per_business, oldField),
    detail: detailOf({
      limit: codeOf(v.max_daily_conversations_per_business) ?? codeOf(v.current_limit),
      quality: rating,
    }),
  };
}

/**
 * Restrictions that do not stop alerts going out: adding numbers, calls, answering a person, and
 * making or directly sending new kinds of templates. Any other, known or not, blocks.
 */
const SENDING_UNAFFECTED: ReadonlySet<string> = new Set([
  'RESTRICTED_ADD_PHONE_NUMBER_ACTION',
  'RESTRICTED_BIZ_INITIATED_AND_USER_INITIATED_CALLING',
  'RESTRICTED_BUSINESS_INITIATED_CALLING',
  'RESTRICTED_CUSTOMER_INITIATED_MESSAGING',
  'RESTRICTED_DIRECT_SEND_UTILITY_TEMPLATES',
  'RESTRICTED_USER_INITIATED_CALLING',
  'RESTRICTED_USER_INITIATED_CALLING_CALL_BUTTON_HIDDEN',
  'RESTRICTED_UTILITY_TEMPLATES',
]);

/** Account events that are kept as history and ask nobody to act. */
const HISTORY_ONLY: ReadonlySet<string> = new Set([
  'ACCOUNT_RECONNECTED',
  'AD_ACCOUNT_LINKED',
  'AUTH_INTL_PRICE_ELIGIBILITY_UPDATE',
  'BUSINESS_PRIMARY_LOCATION_COUNTRY_UPDATE',
  'CALLING_QUALITY_UPDATE',
  'CALLING_TIER_UPDATE',
  'MM_LITE_TERMS_SIGNED',
  'PARTNER_ADDED',
  'PARTNER_APP_INSTALLED',
  'PARTNER_APP_UNINSTALLED',
  'PARTNER_CLIENT_CERTIFICATION_STATUS_UPDATE',
  'PARTNER_REMOVED',
  'VOLUME_BASED_PRICING_TIER_UPDATE',
]);

const accountSchema = z.looseObject({
  event: text,
  /** Only on an event about one number. */
  phone_number: text,
  ban_info: z.looseObject({ waba_ban_state: text }).nullish().catch(undefined),
  violation_info: z.looseObject({ violation_type: text }).nullish().catch(undefined),
  restriction_info: z
    .array(z.looseObject({ restriction_type: text }))
    .nullish()
    .catch(undefined),
});

function accountUpdate(v: z.infer<typeof accountSchema>): Outcome {
  const outcome = accountOutcome(v);
  return v.phone_number == null ? outcome : { ...outcome, about: numberOf(v.phone_number) };
}

function accountOutcome(v: z.infer<typeof accountSchema>): Outcome {
  const kind = kindOf(v.event);
  switch (kind) {
    case 'ACCOUNT_DELETED':
      return { kind, alert: MessagingAccountAlert.RESTRICTED, blocks: true, detail: {} };
    case 'ACCOUNT_RESTRICTION': {
      const types = (v.restriction_info ?? []).map((r) => kindOf(r.restriction_type));
      // Nothing said about what is restricted: take it that sending is.
      const blocks = types.length === 0 || types.some((type) => !SENDING_UNAFFECTED.has(type));
      return {
        kind,
        alert: blocks ? MessagingAccountAlert.RESTRICTED : MessagingAccountAlert.WARNING,
        blocks,
        detail: detailOf({ restrictions: types.length > 0 ? types : null }),
      };
    }
    case 'DISABLED_UPDATE': {
      const state = kindOf(v.ban_info?.waba_ban_state);
      const detail = detailOf({ banState: state });
      if (state === 'REINSTATE') return { kind, alert: MessagingAccountAlert.LIFTED, detail };
      if (state === 'SCHEDULE_FOR_DISABLE') {
        return { kind, alert: MessagingAccountAlert.RESTRICTION_ANNOUNCED, detail };
      }
      return { kind, alert: MessagingAccountAlert.RESTRICTED, blocks: true, detail };
    }
    default:
      return {
        kind,
        alert: HISTORY_ONLY.has(kind) ? null : MessagingAccountAlert.WARNING,
        detail: detailOf({ violation: codeOf(v.violation_info?.violation_type) }),
      };
  }
}

const alertsSchema = z.looseObject({
  entity_type: text,
  entity_id: z.union([z.string(), z.number()]).nullish().catch(undefined),
  alert_info: z.looseObject({ alert_severity: text, alert_status: text, alert_type: text }),
});

/** An alert about anything else is about one number: only these speak of the whole account. */
const WHOLE_ACCOUNT: ReadonlySet<string> = new Set(['BUSINESS', 'WABA']);

function accountAlerts({
  entity_type,
  entity_id,
  alert_info,
}: z.infer<typeof alertsSchema>): Outcome {
  const entity = codeOf(entity_type);
  const severity = codeOf(alert_info.alert_severity);
  return {
    kind: kindOf(alert_info.alert_type),
    ...(entity !== null && WHOLE_ACCOUNT.has(entity)
      ? {}
      : { about: entity_id == null ? null : { providerNumberId: String(entity_id) } }),
    alert: severity === 'INFORMATIONAL' ? null : MessagingAccountAlert.WARNING,
    detail: detailOf({
      severity,
      status: codeOf(alert_info.alert_status),
      entity,
    }),
  };
}

const reviewSchema = z.looseObject({ decision: text });

function accountReview(v: z.infer<typeof reviewSchema>): Outcome {
  const kind = kindOf(v.decision);
  if (kind === 'APPROVED') return { kind, alert: MessagingAccountAlert.LIFTED, detail: {} };
  // A rejected account may not be used at all; a waiting one asks for attention.
  return kind === 'REJECTED'
    ? { kind, alert: MessagingAccountAlert.RESTRICTED, blocks: true, detail: {} }
    : { kind, alert: MessagingAccountAlert.WARNING, detail: {} };
}

const BUSINESS_STOPPED = /^(BUSINESS_)?(DISABLED?|RESTRICTED|SUSPENDED|BANNED|BLOCKED)(_|$)/;
const BUSINESS_RESTORED = /^(BUSINESS_)?(ENABLED?|RESTORED|REINSTATED?|ACTIVE|UNBLOCKED)(_|$)/;

const businessStatusSchema = z.looseObject({ event: text, status: text });

function businessStatus(v: z.infer<typeof businessStatusSchema>): Outcome {
  const kind = kindOf(v.event ?? v.status);
  if (BUSINESS_STOPPED.test(kind)) {
    return { kind, alert: MessagingAccountAlert.RESTRICTED, blocks: true, detail: {} };
  }
  if (BUSINESS_RESTORED.test(kind)) {
    return { kind, alert: MessagingAccountAlert.LIFTED, detail: {} };
  }
  return {
    kind,
    alert: kind.startsWith('COMPROMISED')
      ? MessagingAccountAlert.SECURITY
      : MessagingAccountAlert.WARNING,
    detail: {},
  };
}

const capabilitySchema = z.looseObject({
  max_daily_conversation_per_phone: limit,
  max_daily_conversations_per_business: limit,
  max_phone_numbers_per_business: limit,
  max_phone_numbers_per_waba: limit,
});

function businessCapability(v: z.infer<typeof capabilitySchema>): Outcome {
  const daily = readLimit(
    v.max_daily_conversations_per_business,
    v.max_daily_conversation_per_phone,
  );
  const numbers = readLimit(v.max_phone_numbers_per_waba, v.max_phone_numbers_per_business);
  return {
    kind: 'CAPABILITY',
    alert: null,
    ...daily,
    detail: detailOf({
      limit: daily.dailyLimit === null ? 'UNLIMITED' : daily.dailyLimit,
      numbers: numbers.dailyLimit,
    }),
  };
}

const nameSchema = z.looseObject({
  display_phone_number: z.string(),
  decision: text,
  rejection_reason: text,
});

function nameUpdate(v: z.infer<typeof nameSchema>): Outcome {
  return {
    kind: kindOf(v.decision),
    about: numberOf(v.display_phone_number),
    alert: null,
    detail: detailOf({ reason: codeOf(v.rejection_reason) }),
  };
}

const securitySchema = z.looseObject({ display_phone_number: z.string(), event: text });

/** Nobody changes a PIN through the product, so any of these came from the provider's console. */
function security(v: z.infer<typeof securitySchema>): Outcome {
  return {
    kind: kindOf(v.event),
    about: numberOf(v.display_phone_number),
    alert: MessagingAccountAlert.SECURITY,
    detail: {},
  };
}

/** The schema of a field and what its values mean, bound together. */
function handler<S extends z.ZodType>(schema: S, read: (value: z.infer<S>) => Outcome) {
  return (value: unknown): Outcome | null => {
    const parsed = schema.safeParse(value);
    return parsed.success ? read(parsed.data) : null;
  };
}

export const ACCOUNT_HANDLERS: Record<AccountField, (value: unknown) => Outcome | null> = {
  phone_number_quality_update: handler(qualitySchema, qualityUpdate),
  account_update: handler(accountSchema, accountUpdate),
  account_alerts: handler(alertsSchema, accountAlerts),
  account_review_update: handler(reviewSchema, accountReview),
  business_status_update: handler(businessStatusSchema, businessStatus),
  business_capability_update: handler(capabilitySchema, businessCapability),
  phone_number_name_update: handler(nameSchema, nameUpdate),
  security: handler(securitySchema, security),
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * What makes two events the same one. Without a time it is the hour they arrived in: the provider
 * repeats a failed call soonest, so repeats still collapse, while a second restriction that looks
 * like the first is missed for an hour at most, not a day. A later repeat acts again, which can
 * only block a sender, never activate one.
 */
function eventKeyOf({ accountId, field, time, receivedAt, value }: WebhookChange): string {
  const when =
    time === null ? `hour ${Math.floor(receivedAt.getTime() / HOUR_MS)}` : time.getTime();
  return createHash('sha256')
    .update(JSON.stringify([accountId, field, when, value]))
    .digest('hex');
}

/** Never throws. `unparsed`: the field of each change, or limit, that could not be read. */
export function parseAccountEvents(changes: readonly WebhookChange[]): {
  events: AccountEvent[];
  unparsed: AccountField[];
} {
  const events: AccountEvent[] = [];
  const unparsed: AccountField[] = [];
  for (const change of changes) {
    const { accountId, time, receivedAt, field, value } = change;
    if (!isAccountField(field)) continue;
    const outcome = accountId === null ? null : ACCOUNT_HANDLERS[field](value);
    if (accountId === null || outcome === null) {
      unparsed.push(field);
      continue;
    }
    if (outcome.unreadableLimit) unparsed.push(field);
    events.push({
      ...outcome,
      providerAccountId: accountId,
      field,
      eventKey: eventKeyOf(change),
      occurredAt: time === null ? null : notAfter(time, receivedAt),
      receivedAt,
    });
  }
  return { events, unparsed };
}
