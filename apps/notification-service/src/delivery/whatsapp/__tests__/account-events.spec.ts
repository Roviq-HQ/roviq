import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_FIELDS,
  ACCOUNT_HANDLERS,
  type AccountEvent,
  dailyLimitOf,
  parseAccountEvents,
} from '../account-events.ts';
import { webhookChanges } from '../webhook-changes.ts';

const TIME = 1_748_454_394;

const NOW = new Date((TIME + 600) * 1000);

function parseAll(
  field: string,
  value: unknown,
  entry: Record<string, unknown> = {},
  receivedAt = NOW,
) {
  return parseAccountEvents(
    webhookChanges(
      {
        entry: [{ id: 'acct-1', time: TIME, ...entry, changes: [{ field, value }] }],
      },
      receivedAt,
    ),
  );
}
const parse = (...args: Parameters<typeof parseAll>): AccountEvent[] => parseAll(...args).events;
const one = (field: string, value: unknown) => {
  const [event, ...rest] = parse(field, value);
  expect(rest).toEqual([]);
  if (!event) throw new Error(`no event for ${field}`);
  return event;
};

describe('account events: the fields', () => {
  it('should have a schema and a handler for every field, each refusing what is not an object', () => {
    expect(Object.keys(ACCOUNT_HANDLERS).sort()).toEqual([...ACCOUNT_FIELDS].sort());
    for (const field of ACCOUNT_FIELDS) {
      for (const value of [null, 'text', 5, []]) {
        expect(parseAll(field, value)).toEqual({ events: [], unparsed: [field] });
      }
    }
  });

  it('should take the account and the time from the entry', () => {
    expect(one('account_update', { event: 'PARTNER_ADDED' })).toMatchObject({
      providerAccountId: 'acct-1',
      occurredAt: new Date(TIME * 1000),
    });
    expect(parse('account_update', { event: 'PARTNER_ADDED' }, { id: undefined })).toEqual([]);
  });

  it('should give a repeated event the same key, and the same event of another time another key', () => {
    const value = { event: 'ACCOUNT_DELETED' };
    const [first] = parse('account_update', value);
    const [again] = parse('account_update', value);
    const [later] = parse('account_update', value, { time: TIME + 60 });
    const [elsewhere] = parse('account_update', value, { id: 'acct-2' });

    expect(again?.eventKey).toBe(first?.eventKey);
    expect(new Set([first?.eventKey, later?.eventKey, elsewhere?.eventKey]).size).toBe(3);
  });

  it('should collapse repeats of an event without a time within its hour, and not after', () => {
    const keyAt = (received: string, entry: Record<string, unknown> = { time: undefined }) =>
      parse('account_update', { event: 'ACCOUNT_DELETED' }, entry, new Date(received))[0]?.eventKey;
    const first = keyAt('2026-11-23T06:05:00.000Z');

    expect(keyAt('2026-11-23T06:55:00.000Z')).toBe(first);
    expect(keyAt('2026-11-23T07:05:00.000Z')).not.toBe(first);
    // A time that cannot be read is no time.
    expect(keyAt('2026-11-23T06:55:00.000Z', { time: 'soon' })).toBe(first);
  });

  it('should not place an event after it arrived', () => {
    const [future] = parse('account_update', { event: 'ACCOUNT_DELETED' }, { time: 4_000_000_000 });

    expect(future?.occurredAt).toEqual(NOW);
  });
});

describe('account_update', () => {
  it.each([
    ['a deleted account', { event: 'ACCOUNT_DELETED' }, true, 'RESTRICTED'],
    [
      'a ban',
      { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' } },
      true,
      'RESTRICTED',
    ],
    ['a ban without its state', { event: 'DISABLED_UPDATE' }, true, 'RESTRICTED'],
    [
      'an announced ban',
      { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'SCHEDULE_FOR_DISABLE' } },
      undefined,
      'RESTRICTION_ANNOUNCED',
    ],
    [
      'a lifted ban',
      { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE' } },
      undefined,
      'LIFTED',
    ],
    [
      'a restriction of sending',
      {
        event: 'ACCOUNT_RESTRICTION',
        restriction_info: [
          { restriction_type: 'RESTRICTED_ADD_PHONE_NUMBER_ACTION' },
          { restriction_type: 'RESTRICTED_BIZ_INITIATED_MESSAGING' },
        ],
      },
      true,
      'RESTRICTED',
    ],
    ['a restriction that says nothing more', { event: 'ACCOUNT_RESTRICTION' }, true, 'RESTRICTED'],
    [
      'a restriction added since',
      {
        event: 'ACCOUNT_RESTRICTION',
        restriction_info: [{ restriction_type: 'RESTRICTED_SOMETHING_NEW' }],
      },
      true,
      'RESTRICTED',
    ],
    [
      'a restriction of calls only',
      {
        event: 'ACCOUNT_RESTRICTION',
        restriction_info: [{ restriction_type: 'RESTRICTED_BUSINESS_INITIATED_CALLING' }],
      },
      false,
      'WARNING',
    ],
    ['a violation', { event: 'ACCOUNT_VIOLATION' }, undefined, 'WARNING'],
    ['an event added since', { event: 'SOMETHING_NEW' }, undefined, 'WARNING'],
    ['an event that asks nobody to act', { event: 'PARTNER_ADDED' }, undefined, null],
  ])('%s', (_case, value, blocks, alert) => {
    const event = one('account_update', value);

    expect(event.blocks).toBe(blocks);
    expect(event.alert).toBe(alert);
  });

  it('should keep code words only: no free text, no person, no partner', () => {
    const event = one('account_update', {
      event: 'ACCOUNT_VIOLATION',
      violation_info: { violation_type: 'ADULT' },
      phone_number: '15550783881',
      waba_info: { owner_business_id: '1', ad_account_linked: 'x' },
      note: 'Call Meera about this',
    });

    expect(event.detail).toEqual({ violation: 'ADULT' });
    expect(one('account_update', { event: 'call Meera; about <this>' }).kind).toBe('UNKNOWN');
  });
});

describe('phone_number_quality_update', () => {
  const quality = (value: Record<string, unknown>) =>
    one('phone_number_quality_update', { display_phone_number: '+91 90000-00001', ...value });

  it.each([
    ['a flagged number', { event: 'FLAGGED' }, { quality: 'FLAGGED', alert: 'FLAGGED' }],
    ['a number no longer flagged', { event: 'UNFLAGGED' }, { quality: null, alert: null }],
    ['a low quality', { quality_rating: 'RED' }, { quality: 'RED', alert: 'QUALITY_LOW' }],
    ['a good quality', { quality_rating: 'GREEN' }, { quality: 'GREEN', alert: null }],
    [
      'a lowered limit',
      { event: 'DOWNGRADE', old_limit: 'TIER_10K', current_limit: 'TIER_2K' },
      { dailyLimit: 2000, alert: 'LIMIT_LOWERED' },
    ],
    [
      'a raised limit',
      { event: 'UPGRADE', max_daily_conversations_per_business: 'TIER_100K' },
      { dailyLimit: 100_000, alert: null },
    ],
    [
      'no limit any more',
      { event: 'UPGRADE', max_daily_conversations_per_business: 'TIER_UNLIMITED' },
      { dailyLimit: null },
    ],
  ])('%s', (_case, value, expected) => {
    expect(quality(value)).toMatchObject({ about: { digits: '919000000001' }, ...expected });
  });

  it('should not read a throughput level as a messaging limit', () => {
    const event = quality({ event: 'THROUGHPUT_UPGRADE', current_limit: 'TIER_UNLIMITED' });

    expect(event).not.toHaveProperty('dailyLimit');
    expect(event).not.toHaveProperty('quality');
  });
});

describe('the other fields', () => {
  it.each([
    ['account_review_update', { decision: 'REJECTED' }, { blocks: true, alert: 'RESTRICTED' }],
    ['account_review_update', { decision: 'APPROVED' }, { alert: 'LIFTED' }],
    ['account_review_update', { decision: 'PENDING' }, { alert: 'WARNING' }],
    ['business_status_update', { event: 'DISABLED' }, { blocks: true, alert: 'RESTRICTED' }],
    ['business_status_update', { event: 'RESTORED' }, { alert: 'LIFTED' }],
    ['business_status_update', { event: 'COMPROMISED_NOTIFICATION' }, { alert: 'SECURITY' }],
    ['business_status_update', { event: 'SOMETHING_NEW' }, { alert: 'WARNING' }],
    [
      'business_capability_update',
      { max_daily_conversations_per_business: 2000, max_phone_numbers_per_waba: 25 },
      { dailyLimit: 2000, alert: null, detail: { limit: 2000, numbers: 25 } },
    ],
    [
      'business_capability_update',
      { max_daily_conversation_per_phone: 250 },
      { dailyLimit: 250, alert: null },
    ],
    [
      'business_capability_update',
      { max_daily_conversations_per_business: -1 },
      { dailyLimit: null },
    ],
    [
      'account_alerts',
      {
        entity_type: 'BUSINESS',
        entity_id: '506914307656634',
        alert_info: {
          alert_severity: 'WARNING',
          alert_status: 'ACTIVE',
          alert_type: 'INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED',
          alert_description: 'Limits cannot be increased for your business Lucky Shrub.',
        },
      },
      {
        kind: 'INCREASED_CAPABILITIES_ELIGIBILITY_DEFERRED',
        alert: 'WARNING',
        detail: { severity: 'WARNING', status: 'ACTIVE', entity: 'BUSINESS' },
      },
    ],
    [
      'account_alerts',
      { alert_info: { alert_severity: 'INFORMATIONAL', alert_type: 'OBA_APPROVED' } },
      { alert: null },
    ],
    [
      'phone_number_name_update',
      {
        display_phone_number: '15550783881',
        decision: 'REJECTED',
        requested_verified_name: 'Lucky Shrub',
        rejection_reason: 'NAME_EMPLOYEE_ISSUE',
      },
      { kind: 'REJECTED', alert: null, detail: { reason: 'NAME_EMPLOYEE_ISSUE' } },
    ],
    [
      'security',
      { display_phone_number: '15550783881', event: 'PIN_CHANGED', requester: '61555822107539' },
      { kind: 'PIN_CHANGED', alert: 'SECURITY', about: { digits: '15550783881' }, detail: {} },
    ],
  ])('%s %j', (field, value, expected) => {
    expect(one(field, value)).toMatchObject(expected);
  });
});

describe('a limit that cannot be read', () => {
  it.each(['phone_number_quality_update', 'business_capability_update'])(
    '%s should be kept without one, and counted',
    (field) => {
      const { events, unparsed } = parseAll(field, {
        display_phone_number: '15550783881',
        event: 'UPGRADE',
        max_daily_conversations_per_business: 0.5,
      });

      expect(unparsed).toEqual([field]);
      expect(events).toHaveLength(1);
      expect(events[0]).not.toHaveProperty('dailyLimit');
    },
  );
});

describe('whom an event is about', () => {
  const alert = (entity: Record<string, unknown>) =>
    one('account_alerts', { ...entity, alert_info: { alert_type: 'PROFILE_PICTURE_LOST' } });

  it.each([{ entity_type: 'BUSINESS', entity_id: '5' }, { entity_type: 'WABA' }])(
    '%j should be the whole account',
    (entity) => {
      expect(alert(entity)).not.toHaveProperty('about');
    },
  );

  it.each([
    [{ entity_type: 'PHONE_NUMBER', entity_id: 'number-1' }, { providerNumberId: 'number-1' }],
    [{ entity_type: 'PHONE_NUMBER', entity_id: 5 }, { providerNumberId: '5' }],
    [{ entity_type: 'PHONE_NUMBER' }, null],
    [{ entity_type: 'SOMETHING_NEW', entity_id: '5' }, { providerNumberId: '5' }],
    [{}, null],
  ])('%j should be one number', (entity, about) => {
    expect(alert(entity)).toMatchObject({ about });
  });

  it('should be the number an account event names, else the whole account', () => {
    const event = { event: 'ACCOUNT_VIOLATION' };

    expect(one('account_update', event)).not.toHaveProperty('about');
    expect(one('account_update', { ...event, phone_number: '+91 90000-00001' })).toMatchObject({
      about: { digits: '919000000001' },
    });
    expect(one('account_update', { ...event, phone_number: '-' })).toMatchObject({ about: null });
  });
});

describe('dailyLimitOf', () => {
  it.each([
    ['TIER_50', 50],
    ['TIER_1K', 1000],
    ['TIER_100K', 100_000],
    ['TIER_UNLIMITED', null],
    ['TIER_NOT_SET', undefined],
    ['TIER_SOMETHING', 'unreadable'],
    ['250', 250],
    [2000, 2000],
    [-1, null],
    [undefined, undefined],
    [null, undefined],
    ['TIER_2K', 2000],
    [2_147_483_647, 2_147_483_647],
    [2_147_483_648, 'unreadable'],
    ['TIER_9999999K', 'unreadable'],
    [0.5, 'unreadable'],
    [250.5, 'unreadable'],
    [0, 'unreadable'],
    ['TIER_0', 'unreadable'],
    [-2, 'unreadable'],
    [Number.POSITIVE_INFINITY, 'unreadable'],
    [Number.NaN, 'unreadable'],
    [{}, 'unreadable'],
  ])('%s', (raw, expected) => {
    expect(dailyLimitOf(raw)).toBe(expected);
  });
});
