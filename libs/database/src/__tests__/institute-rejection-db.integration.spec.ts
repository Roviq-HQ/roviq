/** What the database holds and who reads or writes it when an institute request is rejected. */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, asReseller, expectRefused, inRolledBackTx } from './role-helpers.ts';
import { TEST_POOLER_URL } from './test-helpers.ts';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const REASON = 'The affiliation certificate is not readable';

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 3 });
});

afterAll(async () => {
  await pool.end();
});

/** A rejected institute of a new reseller. Runs as `roviq_admin`. */
async function createRejected(client: pg.PoolClient) {
  const tag = randomUUID().slice(0, 8);
  const reseller = await client.query<{ id: string }>(
    `INSERT INTO resellers (name, slug, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`,
    [`Rejection ${tag}`, `rejection-${tag}`, SYSTEM],
  );
  const resellerId = reseller.rows[0].id;
  const institute = await client.query<{ id: string }>(
    `INSERT INTO institutes (name, slug, reseller_id, status, rejection_reason, rejected_at,
                             rejected_by, created_by, updated_by)
     VALUES ($1, $2, $3, 'REJECTED', $4, now(), $5, $5, $5) RETURNING id`,
    [JSON.stringify({ en: tag }), `rejection-inst-${tag}`, resellerId, REASON, SYSTEM],
  );
  return { id: institute.rows[0].id, resellerId };
}

const readReason = (client: pg.PoolClient, id: string) =>
  client.query(`SELECT rejection_reason AS reason FROM institutes_live WHERE id = $1`, [id]);

describe('institute rejection, as the database roles', () => {
  it('is read by the reseller of the institute and by no other', async () => {
    await inRolledBackTx(pool, async (client) => {
      const a = await createRejected(client);
      const b = await createRejected(client);
      await asReseller(client, a.resellerId);
      expect((await readReason(client, a.id)).rows).toEqual([{ reason: REASON }]);
      expect((await readReason(client, b.id)).rows).toEqual([]);
    });
  });

  it('is not read by another institute', async () => {
    await inRolledBackTx(pool, async (client) => {
      const a = await createRejected(client);
      const b = await createRejected(client);
      await asInstitute(client, b.id);
      expect((await readReason(client, a.id)).rows).toEqual([]);
    });
  });

  it.each([
    ['rejection_reason', `'A nicer reason'`],
    ['rejected_at', 'now()'],
    ['rejected_by', 'NULL'],
    ['status', `'PENDING'`],
  ])('is not written by the reseller (%s)', async (column, value) => {
    await inRolledBackTx(pool, async (client) => {
      const a = await createRejected(client);
      await asReseller(client, a.resellerId);
      await expectRefused(
        client,
        /permission denied for table institutes/,
        `UPDATE institutes SET ${column} = ${value} WHERE id = $1`,
        [a.id],
      );
    });
  });

  it.each([
    ['a status other than REJECTED', `status = 'PENDING'`],
    ['no time', 'rejected_at = NULL'],
    ['no person', 'rejected_by = NULL'],
    ['no reason', 'rejection_reason = NULL'],
    ['a blank reason', `rejection_reason = '   '`],
    ['a reason over the limit', `rejection_reason = repeat('x', 501)`],
  ])('is not kept with %s', async (_name, change) => {
    await inRolledBackTx(pool, async (client) => {
      const a = await createRejected(client);
      await expectRefused(
        client,
        /institutes_rejection_valid/,
        `UPDATE institutes SET ${change} WHERE id = $1`,
        [a.id],
      );
    });
  });

  it('is cleared together with the status', async () => {
    await inRolledBackTx(pool, async (client) => {
      const a = await createRejected(client);
      const updated = await client.query(
        `UPDATE institutes SET status = 'PENDING', rejection_reason = NULL, rejected_at = NULL,
                rejected_by = NULL WHERE id = $1 RETURNING id`,
        [a.id],
      );
      expect(updated.rowCount).toBe(1);
    });
  });
});
