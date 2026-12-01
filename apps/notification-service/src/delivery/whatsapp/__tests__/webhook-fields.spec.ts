import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMarketingPreferences } from '../marketing-preferences';
import { webhookChanges } from '../webhook-changes';
import {
  ignoredFieldLabels,
  SUBSCRIBED_WEBHOOK_FIELDS,
  UNUSED_WEBHOOK_FIELDS,
} from '../webhook-fields';

const ROOT = path.resolve(__dirname, '../../../../../..');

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
    const changes = webhookChanges({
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
    });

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
    expect(webhookChanges(body)).toEqual([]);
  });

  it('should keep the changes beside one it cannot read', () => {
    expect(
      webhookChanges({
        entry: [null, { id: 7, time: 'soon', changes: [null, { field: 'calls', value: 1 }] }],
      }),
    ).toEqual([{ accountId: '7', time: null, field: 'calls', value: 1 }]);
  });
});

describe('parseMarketingPreferences', () => {
  const parse = (...preferences: unknown[]) =>
    parseMarketingPreferences(
      webhookChanges({
        entry: [
          {
            changes: [
              {
                field: 'user_preferences',
                value: {
                  metadata: { phone_number_id: 'number-1' },
                  contacts: [{ profile: { name: 'Meera' }, wa_id: '919000000001' }],
                  user_preferences: preferences,
                },
              },
            ],
          },
        ],
      }),
    );
  const stop = {
    wa_id: '919000000001',
    user_id: 'IN.1',
    category: 'marketing_messages',
    value: 'stop',
    timestamp: 1_731_705_721,
  };

  it('should read a stop and a resume, with who and when', () => {
    const [first, second] = parse(stop, { ...stop, value: 'resume', timestamp: 1_731_705_800 });

    expect(first).toMatchObject({
      providerNumberId: 'number-1',
      phone: '+919000000001',
      providerUserId: 'IN.1',
      action: 'STOP',
      at: new Date(1_731_705_721_000),
    });
    expect(second?.action).toBe('START');
    expect(second?.eventId).not.toBe(first?.eventId);
    expect(parse(stop)[0]?.eventId).toBe(first?.eventId);
  });

  it('should keep no phone in the event id', () => {
    expect(parse(stop)[0]?.eventId).not.toContain('9000000001');
  });

  it.each([
    ['another category', { ...stop, category: 'something_else' }],
    ['another value', { ...stop, value: 'maybe' }],
    ['nobody', { ...stop, wa_id: undefined, user_id: undefined }],
    ['text', 'stop'],
  ])('should drop %s', (_case, raw) => {
    expect(parse(raw)).toEqual([]);
  });
});
