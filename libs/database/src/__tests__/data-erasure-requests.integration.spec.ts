/**
 * The database rules on `data_erasure_requests` and on the erasure setup of an institute,
 * attempted as each role. Who may ask and decide is held by the operations; what is held here is
 * the institute boundary, that a request only moves forward, and that what it erases is fixed.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, asReseller, become, expectRefused, inRolledBackTx } from './role-helpers.ts';
import { TEST_POOLER_URL } from './test-helpers.ts';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const ROVIQ_DIRECT = '00000000-0000-7000-a000-000000000011';
const DENIED = /permission denied/;
const ROW_SECURITY = /row-level security/;
const GUARD = /data_erasure_requests_guard/;

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 2 });
});
afterAll(async () => {
  await pool.end();
});

interface Institute {
  tenantId: string;
  userId: string;
  membershipId: string;
  studentProfileId: string;
}

async function createInstitute(client: pg.PoolClient): Promise<Institute> {
  const tag = randomUUID().slice(0, 8);
  const one = async (text: string, params: unknown[]): Promise<string> =>
    (await client.query<{ id: string }>(text, params)).rows[0].id;
  const tenantId = await one(
    `INSERT INTO institutes (name, slug, reseller_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [JSON.stringify({ en: `Erasure ${tag}` }), `erasure-${tag}`, ROVIQ_DIRECT, SYSTEM],
  );
  const roleId = await one(
    `INSERT INTO roles (tenant_id, scope, name, abilities, created_by, updated_by)
     VALUES ($1, 'institute', $2, '[]', $3, $3) RETURNING id`,
    [tenantId, JSON.stringify({ en: `Erasure ${tag}` }), SYSTEM],
  );
  const userId = await one(
    `INSERT INTO users (username, email, password_hash, origin_tenant_id, created_by, updated_by)
     VALUES ($1, $2, 'not-a-real-hash', $3, $4, $4) RETURNING id`,
    [`era-${tag}`, `era-${tag}@test.local`, tenantId, SYSTEM],
  );
  const membershipId = await one(
    `INSERT INTO memberships (user_id, tenant_id, role_id, status, created_by, updated_by)
     VALUES ($1, $2, $3, 'ACTIVE', $4, $4) RETURNING id`,
    [userId, tenantId, roleId, SYSTEM],
  );
  const studentProfileId = await one(
    `INSERT INTO student_profiles
       (tenant_id, user_id, membership_id, admission_number, admission_date, created_by, updated_by)
     VALUES ($1, $2, $3, $4, '2031-04-01', $5, $5) RETURNING id`,
    [tenantId, userId, membershipId, `ERA-${tag}`, SYSTEM],
  );
  return { tenantId, userId, membershipId, studentProfileId };
}

const ASK = `INSERT INTO data_erasure_requests
    (tenant_id, student_profile_id, requested_by_membership_id, channel, status, due_at, created_by, updated_by)
  VALUES ($1, $2, $3, 'PORTAL', $4, now() + $5::interval, $6, $6) RETURNING id`;
const askParams = (
  inst: Institute,
  extra: { status?: string; due?: string; tenantId?: string } = {},
) => [
  extra.tenantId ?? inst.tenantId,
  inst.studentProfileId,
  inst.membershipId,
  extra.status ?? 'PENDING',
  extra.due ?? '90 days',
  inst.userId,
];
const ask = async (client: pg.PoolClient, inst: Institute) =>
  (await client.query<{ id: string }>(ASK, askParams(inst))).rows[0].id;

const APPROVE = `UPDATE data_erasure_requests
    SET status = 'APPROVED', student_state = 'ENROLLED', policy_version = 1,
        erase_items = '["PHOTO"]', decided_at = now(), decided_by_membership_id = $2
  WHERE id = $1`;
const BEGIN = `UPDATE data_erasure_requests SET status = 'IN_PROGRESS', started_at = now(), failure_code = NULL WHERE id = $1`;
const COMPLETE = `UPDATE data_erasure_requests
    SET status = 'COMPLETED', completed_at = now(), report = '{"items":[],"filesRemoved":0}' WHERE id = $1`;
const FAIL = `UPDATE data_erasure_requests SET status = 'FAILED', failure_code = 'ERASE_FAILED' WHERE id = $1`;

describe('data erasure requests: the institute role', () => {
  it('should record, approve, run and complete a request', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      await asInstitute(client, inst.tenantId);
      const id = await ask(client, inst);
      await client.query(APPROVE, [id, inst.membershipId]);
      await client.query(BEGIN, [id]);
      await client.query(FAIL, [id]);
      await client.query(BEGIN, [id]);
      await client.query(COMPLETE, [id]);
      const row = await client.query(
        'SELECT status FROM data_erasure_requests_live WHERE id = $1',
        [id],
      );
      expect(row.rows).toEqual([{ status: 'COMPLETED' }]);
    });
  });

  it("should neither read, change nor add to another institute's requests", async () => {
    await inRolledBackTx(pool, async (client) => {
      const other = await createInstitute(client);
      const inst = await createInstitute(client);
      await asInstitute(client, other.tenantId);
      const theirs = await ask(client, other);
      await asInstitute(client, inst.tenantId);
      expect((await client.query('SELECT id FROM data_erasure_requests')).rows).toEqual([]);
      expect((await client.query('SELECT id FROM data_erasure_requests_live')).rows).toEqual([]);
      expect((await client.query(APPROVE, [theirs, inst.membershipId])).rowCount).toBe(0);
      await expectRefused(client, ROW_SECURITY, ASK, askParams(other));
      // The student of another institute, in this institute's row.
      await expectRefused(client, /student_profile_id_tenant_fkey/, ASK, [
        inst.tenantId,
        other.studentProfileId,
        inst.membershipId,
        'PENDING',
        '90 days',
        inst.userId,
      ]);
    });
  });

  it('should not change who asked, about whom, or remove a request', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      await asInstitute(client, inst.tenantId);
      const id = await ask(client, inst);
      for (const column of [
        'student_profile_id = student_profile_id',
        'requested_by_membership_id = requested_by_membership_id',
        "channel = 'WRITTEN'",
        "note = 'x'",
        'due_at = now()',
        'deleted_at = now()',
        'tenant_id = tenant_id',
      ]) {
        await expectRefused(
          client,
          DENIED,
          `UPDATE data_erasure_requests SET ${column} WHERE id = $1`,
          [id],
        );
      }
      await expectRefused(client, DENIED, 'DELETE FROM data_erasure_requests WHERE id = $1', [id]);
    });
  });
});

describe('data erasure requests: rules for every role', () => {
  const asOwner = (client: pg.PoolClient) => become(client, 'roviq_admin');

  it('should start as PENDING and move forward only', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      for (const status of ['APPROVED', 'IN_PROGRESS', 'COMPLETED', 'WITHDRAWN']) {
        await expectRefused(client, GUARD, ASK, askParams(inst, { status }));
      }
      const id = await ask(client, inst);
      await expectRefused(client, GUARD, BEGIN, [id]);
      await expectRefused(client, GUARD, FAIL, [id]);
      await client.query(APPROVE, [id, inst.membershipId]);
      for (const status of ['PENDING', 'REJECTED', 'WITHDRAWN', 'COMPLETED', 'FAILED']) {
        await expectRefused(
          client,
          GUARD,
          'UPDATE data_erasure_requests SET status = $2 WHERE id = $1',
          [id, status],
        );
      }
      await client.query(BEGIN, [id]);
      await client.query(COMPLETE, [id]);
      for (const status of ['PENDING', 'APPROVED', 'IN_PROGRESS', 'FAILED']) {
        await expectRefused(
          client,
          GUARD,
          'UPDATE data_erasure_requests SET status = $2 WHERE id = $1',
          [id, status],
        );
      }
      await asOwner(client);
    });
  });

  it('should keep what was fixed at approval, the decision and the result', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      const id = await ask(client, inst);
      await client.query(APPROVE, [id, inst.membershipId]);
      for (const change of [
        `erase_items = '["PHOTO","ADDRESSES"]'`,
        "student_state = 'LEFT'",
        'policy_version = 2',
        "decided_at = now() + interval '1 day'",
      ]) {
        await expectRefused(
          client,
          GUARD,
          `UPDATE data_erasure_requests SET ${change} WHERE id = $1`,
          [id],
        );
      }
      await client.query(BEGIN, [id]);
      await client.query(COMPLETE, [id]);
      await expectRefused(
        client,
        GUARD,
        `UPDATE data_erasure_requests SET report = '{}' WHERE id = $1`,
        [id],
      );
      await expectRefused(
        client,
        GUARD,
        "UPDATE data_erasure_requests SET channel = 'WRITTEN' WHERE id = $1",
        [id],
      );
    });
  });

  it('should fix the three parts together, with at least one item, exactly when approved', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      const id = await ask(client, inst);
      const approve = (set: string) =>
        `UPDATE data_erasure_requests SET status = 'APPROVED', decided_at = now(),
           decided_by_membership_id = $2${set} WHERE id = $1`;
      const params = [id, inst.membershipId];
      await expectRefused(client, /chk_erasure_fixed_at_approval/, approve(''), params);
      await expectRefused(
        client,
        /chk_erasure_fixed_at_approval/,
        approve(`, student_state = 'LEFT', policy_version = 1`),
        params,
      );
      for (const items of ['[]', '{}', '"PHOTO"']) {
        await expectRefused(
          client,
          /chk_erasure_items/,
          approve(`, student_state = 'LEFT', policy_version = 1, erase_items = '${items}'`),
          params,
        );
      }
      await expectRefused(
        client,
        /chk_erasure_fixed_at_approval/,
        `UPDATE data_erasure_requests SET student_state = 'LEFT', policy_version = 1, erase_items = '["PHOTO"]' WHERE id = $1`,
        [id],
      );
    });
  });

  it('should ask a decision, a reason and a result of the statuses that have one', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      const id = await ask(client, inst);
      const set = (text: string) => `UPDATE data_erasure_requests SET ${text} WHERE id = $1`;
      await expectRefused(
        client,
        /chk_erasure_decided/,
        set("status = 'REJECTED', rejection_reason = 'A reason of some length'"),
        [id],
      );
      await expectRefused(client, /chk_erasure_decided/, set('decided_at = now()'), [id]);
      for (const reason of ['NULL', "'short'"]) {
        await expectRefused(
          client,
          /chk_erasure_rejection_reason/,
          `UPDATE data_erasure_requests SET status = 'REJECTED', decided_at = now(),
             decided_by_membership_id = $2, rejection_reason = ${reason} WHERE id = $1`,
          [id, inst.membershipId],
        );
      }
      await expectRefused(
        client,
        /chk_erasure_due_after_created/,
        ASK,
        askParams({ ...inst }, { due: '-1 day' }),
      );
      await client.query(APPROVE, [id, inst.membershipId]);
      await expectRefused(client, /chk_erasure_started/, set("status = 'IN_PROGRESS'"), [id]);
      await client.query(BEGIN, [id]);
      await expectRefused(client, /chk_erasure_failed/, set("status = 'FAILED'"), [id]);
      await expectRefused(
        client,
        /chk_erasure_completed/,
        set("status = 'COMPLETED', completed_at = now()"),
        [id],
      );
      await client.query(set('pending_file_ids = ARRAY[uuidv7()]'), [id]);
      await expectRefused(client, /chk_erasure_completed/, COMPLETE, [id]);
    });
  });

  it.each(['roviq_app', 'roviq_admin'] as const)(
    'should keep files waiting only for a run that began, each named, as %s',
    async (role) => {
      await inRolledBackTx(pool, async (client) => {
        const inst = await createInstitute(client);
        if (role === 'roviq_app') await asInstitute(client, inst.tenantId);
        else await become(client, role);
        const PENDING_FILES = /chk_erasure_pending_files/;
        const wait = 'UPDATE data_erasure_requests SET pending_file_ids = $2::uuid[] WHERE id = $1';
        const file = [randomUUID()];
        await expectRefused(
          client,
          PENDING_FILES,
          `INSERT INTO data_erasure_requests
           (tenant_id, student_profile_id, requested_by_membership_id, channel, status, due_at,
            created_by, updated_by, pending_file_ids)
         VALUES ($1, $2, $3, 'PORTAL', $4, now() + $5::interval, $6, $6, $7::uuid[])`,
          [...askParams(inst), file],
        );
        const id = await ask(client, inst);
        await expectRefused(client, PENDING_FILES, wait, [id, file]);
        await client.query(APPROVE, [id, inst.membershipId]);
        await expectRefused(client, PENDING_FILES, wait, [id, file]);
        await client.query(BEGIN, [id]);
        await expectRefused(client, PENDING_FILES, wait, [id, [file[0], null]]);
        await client.query(wait, [id, file]);
        await client.query(FAIL, [id]);
        await expectRefused(client, PENDING_FILES, wait, [id, [null]]);
        await client.query(wait, [id, file]);
        await client.query(BEGIN, [id]);
        await client.query(wait, [id, []]);
        await client.query(COMPLETE, [id]);
      });
    },
  );

  it('should hold one open request per student', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      const id = await ask(client, inst);
      await expectRefused(client, /uq_data_erasure_requests_open/, ASK, askParams(inst));
      await client.query(APPROVE, [id, inst.membershipId]);
      await client.query(BEGIN, [id]);
      await client.query(FAIL, [id]);
      await expectRefused(client, /uq_data_erasure_requests_open/, ASK, askParams(inst));
      await client.query(BEGIN, [id]);
      await client.query(COMPLETE, [id]);
      await client.query(ASK, askParams(inst));
    });
  });

  it('should give the reseller role nothing', async () => {
    await inRolledBackTx(pool, async (client) => {
      await asReseller(client, ROVIQ_DIRECT);
      await expectRefused(client, DENIED, 'SELECT id FROM data_erasure_requests');
      await expectRefused(client, DENIED, 'SELECT id FROM data_erasure_requests_live');
    });
  });
});

describe('the erasure setup of an institute', () => {
  it('should be an object or nothing', async () => {
    await inRolledBackTx(pool, async (client) => {
      const inst = await createInstitute(client);
      await asInstitute(client, inst.tenantId);
      const set = `INSERT INTO institute_configs (tenant_id, erasure_policy, created_by, updated_by)
        VALUES ($1, $2::jsonb, $3, $3)`;
      for (const value of ['[]', '1', '"x"', 'null']) {
        await expectRefused(client, /chk_institute_configs_erasure_policy/, set, [
          inst.tenantId,
          value,
          inst.userId,
        ]);
      }
      await client.query(set, [inst.tenantId, '{}', inst.userId]);
      const seen = await client.query('SELECT erasure_policy FROM institute_configs_live');
      expect(seen.rows).toEqual([{ erasure_policy: {} }]);
    });
  });
});
