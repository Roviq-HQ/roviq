import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeDateCursor,
  encodeCursor,
  encodeDateCursor,
  encodeOffsetCursor,
} from '../relay-pagination.model.ts';

const refusal = expect.objectContaining({ code: 'VALIDATION_FAILED' });

describe('date cursor', () => {
  it.each([
    ['2026-05-10', randomUUID()],
    [null, randomUUID()],
  ])('reads back the date %s and the id', (date, id) => {
    expect(decodeDateCursor(encodeDateCursor(date, id))).toEqual({ date, id });
  });

  it.each([
    ['not base64 JSON', 'not-a-cursor'],
    ['an id-only cursor', encodeCursor({ id: randomUUID() })],
    ['an offset cursor', encodeOffsetCursor(randomUUID(), 2)],
    [
      'a created-at cursor',
      encodeCursor({ createdAt: '2026-05-10T00:00:00.000000Z', id: randomUUID() }),
    ],
    ['a date that does not exist', encodeDateCursor('2026-02-30', randomUUID())],
    ['year 0', encodeDateCursor('0000-01-01', randomUUID())],
    ['an id that is not a uuid', encodeCursor({ date: '2026-05-10', id: 'x'.repeat(36) })],
    ['a time with the date', encodeCursor({ date: '2026-05-10T10:00:00', id: randomUUID() })],
  ])('refuses %s', (_, cursor) => {
    expect(() => decodeDateCursor(cursor)).toThrow(refusal);
  });
});
