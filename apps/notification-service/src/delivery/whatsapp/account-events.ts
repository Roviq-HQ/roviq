import { createHash } from 'node:crypto';
import { MessagingAccountAlert } from '@roviq/common-types';
import { z } from 'zod';
import type { WebhookChange } from './webhook-changes';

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

/** What one event makes the system do. */
interface Outcome {
  /** The provider's word for what happened. */
  kind: string;
  alert: MessagingAccountAlert | null;
  /** The account may not send: every sender of it is blocked. */
  blocks?: boolean;
  /** Digits of the one number the event is about; absent for the whole account. */
  number?: string | null;
  /** The number's quality now; null when a low quality ended, absent when not said. */
  quality?: string | null;
  /** Messages allowed in 24 hours; null for no limit, absent when not said. */
  dailyLimit?: number | null;
  /** Only the listed, non-personal keys of the field. */
  detail: Detail;
}

export interface AccountEvent extends Outcome {
  providerAccountId: string;
  field: AccountField;
  eventKey: string;
  occurredAt: Date | null;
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

const digitsOf = (raw: string | undefined) => raw?.replace(/\D/g, '') || null;

/** `TIER_2K` → 2000, unlimited → null; undefined when it says nothing about the limit. */
export function dailyLimitOf(raw: unknown): number | null | undefined {
  if (typeof raw === 'number') return raw > 0 ? Math.floor(raw) : null;
  const word = codeOf(raw);
  if (word === null) return undefined;
  if (word === 'TIER_UNLIMITED') return null;
  const match = /^(?:TIER_)?(\d{1,7})(K?)$/.exec(word);
  if (!match) return undefined;
  const limit = Number(match[1]) * (match[2] === 'K' ? 1000 : 1);
  return limit > 0 ? limit : null;
}

const text = z.string().nullish().catch(undefined);
const limit = z.union([z.string(), z.number()]).nullish().catch(undefined);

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
  const ofBusiness = dailyLimitOf(v.max_daily_conversations_per_business);
  // On a throughput change the old field names the throughput, not a messaging limit.
  const dailyLimit =
    ofBusiness === undefined && !kind.startsWith('THROUGHPUT')
      ? dailyLimitOf(v.current_limit)
      : ofBusiness;
  const rating = codeOf(v.quality_rating) ?? codeOf(v.new_quality_score);
  const quality =
    kind === 'FLAGGED' ? 'FLAGGED' : (rating ?? (kind === 'UNFLAGGED' ? null : undefined));
  return {
    kind,
    number: digitsOf(v.display_phone_number),
    alert:
      kind === 'FLAGGED'
        ? MessagingAccountAlert.FLAGGED
        : rating !== null && LOW_QUALITY.has(rating)
          ? MessagingAccountAlert.QUALITY_LOW
          : kind === 'DOWNGRADE'
            ? MessagingAccountAlert.LIMIT_LOWERED
            : null,
    ...(quality === undefined ? {} : { quality }),
    ...(dailyLimit === undefined ? {} : { dailyLimit }),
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
  ban_info: z.looseObject({ waba_ban_state: text }).nullish().catch(undefined),
  violation_info: z.looseObject({ violation_type: text }).nullish().catch(undefined),
  restriction_info: z
    .array(z.looseObject({ restriction_type: text }))
    .nullish()
    .catch(undefined),
});

function accountUpdate(v: z.infer<typeof accountSchema>): Outcome {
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
  alert_info: z.looseObject({ alert_severity: text, alert_status: text, alert_type: text }),
});

function accountAlerts({ entity_type, alert_info }: z.infer<typeof alertsSchema>): Outcome {
  const severity = codeOf(alert_info.alert_severity);
  return {
    kind: kindOf(alert_info.alert_type),
    alert: severity === 'INFORMATIONAL' ? null : MessagingAccountAlert.WARNING,
    detail: detailOf({
      severity,
      status: codeOf(alert_info.alert_status),
      entity: codeOf(entity_type),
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
  const perBusiness = dailyLimitOf(v.max_daily_conversations_per_business);
  const daily =
    perBusiness === undefined ? dailyLimitOf(v.max_daily_conversation_per_phone) : perBusiness;
  return {
    kind: 'CAPABILITY',
    alert: null,
    ...(daily === undefined ? {} : { dailyLimit: daily }),
    detail: detailOf({
      limit: daily === null ? 'UNLIMITED' : daily,
      numbers:
        dailyLimitOf(v.max_phone_numbers_per_waba) ??
        dailyLimitOf(v.max_phone_numbers_per_business),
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
    number: digitsOf(v.display_phone_number),
    alert: null,
    detail: detailOf({ reason: codeOf(v.rejection_reason) }),
  };
}

const securitySchema = z.looseObject({ display_phone_number: z.string(), event: text });

/** Nobody changes a PIN through the product, so any of these came from the provider's console. */
function security(v: z.infer<typeof securitySchema>): Outcome {
  return {
    kind: kindOf(v.event),
    number: digitsOf(v.display_phone_number),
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

/** Anything not understood is dropped, never thrown on. */
export function parseAccountEvents(changes: readonly WebhookChange[]): AccountEvent[] {
  return changes.flatMap(({ accountId, time, field, value }) => {
    if (accountId === null || !isAccountField(field)) return [];
    const outcome = ACCOUNT_HANDLERS[field](value);
    if (outcome === null) return [];
    const eventKey = createHash('sha256')
      .update(JSON.stringify([accountId, field, time?.getTime() ?? null, value]))
      .digest('hex');
    return [{ ...outcome, providerAccountId: accountId, field, eventKey, occurredAt: time }];
  });
}
