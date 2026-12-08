/**
 * `execute()` reads dates and timestamps as text, like a query built from the schema. Drizzle
 * sets those parsers only for queries it maps, so `createDrizzleDb` sets them on the pool;
 * without that node-postgres returns a `Date`, and a `date` lands on local midnight.
 */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDrizzleDb } from '../providers.ts';
import { TEST_SUPERUSER_URL } from './test-helpers.ts';

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_SUPERUSER_URL, max: 1 });
});

afterAll(async () => {
  await pool.end();
});

describe('raw queries through createDrizzleDb', () => {
  it('should return a date and a timestamp as the text PostgreSQL sent', async () => {
    const db = createDrizzleDb(pool);

    const result = await db.execute<{ day: string; at: string }>(
      sql`SELECT date '2026-01-31' AS day, timestamptz '2026-01-31 10:00:00+00' AS at`,
    );

    expect(result.rows[0]?.day).toBe('2026-01-31');
    expect(result.rows[0]?.at).toMatch(/^2026-01-31 \d{2}:\d{2}:00[+-]\d{2}/);
  });
});
