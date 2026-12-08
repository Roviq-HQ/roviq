import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMarketingPreferences } from '../marketing-preferences.ts';
import { webhookChanges } from '../webhook-changes.ts';
import {
  ignoredFieldLabels,
  SUBSCRIBED_WEBHOOK_FIELDS,
  UNUSED_WEBHOOK_FIELDS,
} from '../webhook-fields.ts';

const NOW = new Date('2026-11-23T06:30:00.000Z');
const ROOT = path.resolve(import.meta.dirname, '../../../../../..');

describe('subscribed webhook fields', () => {
  it('should be the list docs/deployment.md tells the operator to subscribe', () => {
    const doc = readFileSync(path.join(ROOT, 'docs/deployment.md'), 'utf8');
    const section = /<!-- webhook-fields:start -->([\s\S]*?)<!-- webhook-fields:end -->/.exec(doc);
    const listed = [...(section?.[1] ?? '').matchAll(/`([a-z_]+)`/g)].map((m) => m[1]);

    expect(listed.sort()).toEqual([...SUBSCRIBED_WEBHOOK_FIELDS].sort());
  });

  it('should name no field as both used and unused', () => {
    expect(UNUSED_WEBHOOK_FIELDS.filter((f) => SUBSCRIBED_WEBHOOK_FIELDS.includes(f))).toEqual([]);
  });

  it('should label an ignored field by a known name only', () => {
    const changes = webhookChanges(
      {
        entry: [
          {
            changes: [
              ...SUBSCRIBED_WEBHOOK_FIELDS.map((field) => ({ field, value: {} })),
              { field: 'calls' },
              { field: 'written by somebody' },
              { value: {} },
            ],
          },
        ],
      },
      NOW,
    );

    expect(ignoredFieldLabels(changes)).toEqual(['calls', 'other', 'other']);
  });
});

describe('webhookChanges', () => {
  it.each([
    ['null', null],
    ['text', 'x'],
    ['no entries', {}],
    ['entries that are no list', { entry: {} }],
  ])('should give none for %s', (_case, body) => {
    expect(webhookChanges(body, NOW)).toEqual([]);
  });

  it('should keep the changes beside one it cannot read', () => {
    expect(
      webhookChanges(
        {
          entry: [null, { id: 7, time: 'soon', changes: [null, { field: 'calls', value: 1 }] }],
        },
        NOW,
      ),
    ).toEqual([{ accountId: '7', time: null, receivedAt: NOW, field: 'calls', value: 1 }]);
  });
});

describe('parseMarketingPreferences', () => {
  const parse = (...choices: unknown[]) =>
    parseMarketingPreferences(
      webhookChanges(
        {
          entry: [
            {
              changes: [
                {
                  field: 'user_preferences',
                  value: {
                    metadata: { phone_number_id: 'number-1' },
                    contacts: [{ profile: { name: 'Meera' }, wa_id: '919000000001' }],
                    user_preferences: choices,
                  },
                },
              ],
            },
          ],
        },
        NOW,
      ),
    );
  const AT = 1_731_705_721;
  const stop = {
    wa_id: '919000000001',
    user_id: 'IN.1',
    category: 'marketing_messages',
    value: 'stop',
    timestamp: AT,
  };
  const only = (...choices: unknown[]) => parse(...choices).preferences;

  it('should read a stop and a resume, with who and when', () => {
    const [first, second] = only(stop, { ...stop, value: 'resume', timestamp: AT + 79 });

    expect(first).toMatchObject({
      providerNumberId: 'number-1',
      phone: '+919000000001',
      providerUserId: 'IN.1',
      action: 'STOP',
      at: new Date(AT * 1000),
    });
    expect(second?.action).toBe('START');
    expect(second?.eventId).not.toBe(first?.eventId);
    expect(only(stop)[0]?.eventId).toBe(first?.eventId);
    expect(first?.eventId).not.toContain('9000000001');
  });

  it.each([
    ['seconds as text', String(AT)],
    ['milliseconds', AT * 1000],
  ])('should read a time in %s', (_case, timestamp) => {
    expect(only({ ...stop, timestamp })[0]?.at).toEqual(new Date(AT * 1000));
  });

  it.each([
    ['none', undefined],
    ['null', null],
    ['text', 'yesterday'],
    ['zero', 0],
    ['a negative one', -5],
    ['one past every date', 9e15],
    ['one past every number', Number.POSITIVE_INFINITY],
    ['an object', {}],
  ])('should take the arrival and no event id for a time that is %s', (_case, timestamp) => {
    expect(only({ ...stop, timestamp })).toMatchObject([{ at: NOW, eventId: null }]);
  });

  it('should not let a time in the future outrank a later choice', () => {
    const [future] = only({ ...stop, timestamp: 4_000_000_000 });

    expect(future?.at).toEqual(NOW);
    expect(future?.eventId).not.toBeNull();
  });

  it.each([
    ['another category', { ...stop, category: 'something_else' }],
    ['another value', { ...stop, value: 'maybe' }],
    ['nobody', { ...stop, wa_id: undefined, user_id: undefined }],
    ['text', 'stop'],
  ])('should count %s as unparsed and keep the choice beside it', (_case, raw) => {
    const { preferences, unparsed } = parse(raw, stop);

    expect(unparsed).toBe(1);
    expect(preferences).toHaveLength(1);
  });

  it('should count a value without the number it is about', () => {
    expect(
      parseMarketingPreferences(
        webhookChanges({ entry: [{ changes: [{ field: 'user_preferences', value: {} }] }] }, NOW),
      ),
    ).toEqual({ preferences: [], unparsed: 1 });
  });
});
