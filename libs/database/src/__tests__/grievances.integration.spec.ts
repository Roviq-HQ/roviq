/**
 * The database rules on `grievances` and on the grievance contact of an institute, attempted
 * as each role.
 *
 * The institute role acts for every member of an institute: the database knows the institute
 * of a request, not the member. So "a member reads and answers only what they may" is held by
 * the operations (the member comes from the token) and the ability rules; what is held here
 * is the institute boundary, that the raised text never changes, that a row is never removed,
 * and that a grievance only moves forward.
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
const GUARD = /grievances_guard/;
const TEXT = 'Please show me every record you hold about my child.';

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
});

interface Institute {
  tenantId: string;
  /** The member who raises. */
  raiser: { userId: string; membershipId: string };
  /** The member who answers. */
  staff: { userId: string; membershipId: string };
  studentProfileId: string;
}

/** An institute of the Roviq Direct reseller with two members and a student. Runs as `roviq_admin`. */
async function createInstitute(client: pg.PoolClient): Promise<Institute> {
  const tag = randomUUID().slice(0, 8);
  const one = async (text: string, params: unknown[]): Promise<string> =>
    (await client.query<{ id: string }>(text, params)).rows[0].id;

  const tenantId = await one(
    `INSERT INTO institutes (name, slug, reseller_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [JSON.stringify({ en: `Grievance ${tag}` }), `grievance-${tag}`, ROVIQ_DIRECT, SYSTEM],
  );
  const roleId = await one(
    `INSERT INTO roles (tenant_id, scope, name, abilities, created_by, updated_by)
     VALUES ($1, 'institute', $2, '[]', $3, $3) RETURNING id`,
    [tenantId, JSON.stringify({ en: `Grievance ${tag}` }), SYSTEM],
  );
  const member = async (label: string) => {
    const userId = await one(
      `INSERT INTO users (username, email, password_hash, origin_tenant_id, created_by, updated_by)
       VALUES ($1, $2, 'not-a-real-hash', $3, $4, $4) RETURNING id`,
      [`grv-${label}-${tag}`, `grv-${label}-${tag}@test.local`, tenantId, SYSTEM],
    );
    const membershipId = await one(
      `INSERT INTO memberships (user_id, tenant_id, role_id, status, created_by, updated_by)
       VALUES ($1, $2, $3, 'ACTIVE', $4, $4) RETURNING id`,
      [userId, tenantId, roleId, SYSTEM],
    );
    return { userId, membershipId };
  };
  const raiser = await member('raiser');
  const staff = await member('staff');
  const studentProfileId = await one(
    `INSERT INTO student_profiles
       (tenant_id, user_id, membership_id, admission_number, admission_date, created_by, updated_by)
     VALUES ($1, $2, $3, $4, '2031-04-01', $5, $5) RETURNING id`,
    [tenantId, raiser.userId, raiser.membershipId, `GRV-${tag}`, SYSTEM],
  );
  return { tenantId, raiser, staff, studentProfileId };
}

interface Raise {
  number?: string;
  status?: string;
  description?: string;
  studentProfileId?: string | null;
  raisedBy?: string;
  dueAt?: string;
}

const RAISE = `INSERT INTO grievances
    (tenant_id, grievance_number, raised_by_membership_id, student_profile_id, category,
     description, status, due_at, created_by, updated_by)
  VALUES ($1, $2, $3, $4, 'ACCESS', $5, $6, now() + $7::interval, $8, $8)
  RETURNING id`;

const raiseParams = (institute: Institute, options: Raise = {}): unknown[] => [
  institute.tenantId,
  options.number ?? 'GRV-000001',
  options.raisedBy ?? institute.raiser.membershipId,
  options.studentProfileId === undefined ? institute.studentProfileId : options.studentProfileId,
  options.description ?? TEXT,
  options.status ?? 'OPEN',
  options.dueAt ?? '90 days',
  institute.raiser.userId,
];

async function raise(
  client: pg.PoolClient,
  institute: Institute,
  options: Raise = {},
): Promise<string> {
  const res = await client.query<{ id: string }>(RAISE, raiseParams(institute, options));
  return res.rows[0].id;
}

const START = `UPDATE grievances
     SET status = 'IN_PROGRESS', version = version + 1, updated_at = now(), updated_by = $2
   WHERE id = $1 AND status = 'OPEN'`;
const RESOLVE = `UPDATE grievances
     SET status = 'RESOLVED', response = $2, resolved_at = now(), resolved_by_membership_id = $3,
         version = version + 1, updated_at = now(), updated_by = $4
   WHERE id = $1 AND status IN ('OPEN', 'IN_PROGRESS')`;
/** Every column that holds the status and the answer, back to an unresolved state. */
const REOPEN = `UPDATE grievances
     SET status = $2, response = NULL, resolved_at = NULL, resolved_by_membership_id = NULL,
         updated_by = $3
   WHERE id = $1`;

const snapshot = async (client: pg.PoolClient, id: string) =>
  (await client.query('SELECT * FROM grievances WHERE id = $1', [id])).rows;

describe('grievances: the institute role', () => {
  it('should raise a grievance, read it, take it up and answer it', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      await asInstitute(client, institute.tenantId);

      const id = await raise(client, institute);
      const stored = await client.query(
        `SELECT grievance_number, status, response, resolved_at, resolved_by_membership_id, version
           FROM grievances_live WHERE id = $1`,
        [id],
      );
      expect(stored.rows).toEqual([
        {
          grievance_number: 'GRV-000001',
          status: 'OPEN',
          response: null,
          resolved_at: null,
          resolved_by_membership_id: null,
          version: 1,
        },
      ]);

      expect((await client.query(START, [id, institute.staff.userId])).rowCount).toBe(1);
      const resolved = await client.query(RESOLVE, [
        id,
        'Here is the list of records.',
        institute.staff.membershipId,
        institute.staff.userId,
      ]);
      expect(resolved.rowCount).toBe(1);
      const after = await client.query(
        `SELECT status, response, resolved_by_membership_id, resolved_at IS NOT NULL AS timed, version
           FROM grievances WHERE id = $1`,
        [id],
      );
      expect(after.rows).toEqual([
        {
          status: 'RESOLVED',
          response: 'Here is the list of records.',
          resolved_by_membership_id: institute.staff.membershipId,
          timed: true,
          version: 3,
        },
      ]);
    });
  });

  it("should neither read, change nor add to another institute's grievances", async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      const foreignId = await raise(client, other);
      const before = await snapshot(client, foreignId);

      await asInstitute(client, own.tenantId);
      expect((await client.query('SELECT id FROM grievances')).rows).toEqual([]);
      expect((await client.query('SELECT id FROM grievances_live')).rows).toEqual([]);
      expect((await client.query(START, [foreignId, own.staff.userId])).rowCount).toBe(0);
      const resolved = await client.query(RESOLVE, [
        foreignId,
        'An answer from another institute.',
        own.staff.membershipId,
        own.staff.userId,
      ]);
      expect(resolved.rowCount).toBe(0);
      // A row written for the other institute.
      await expectRefused(
        client,
        ROW_SECURITY,
        RAISE,
        raiseParams(other, { number: 'GRV-000002' }),
      );
      // A row of its own that names the other institute's member, or child.
      await expectRefused(
        client,
        /grievances_raised_by_membership_id_tenant_fkey/,
        RAISE,
        raiseParams(own, { raisedBy: other.raiser.membershipId }),
      );
      await expectRefused(
        client,
        /grievances_student_profile_id_tenant_fkey/,
        RAISE,
        raiseParams(own, { studentProfileId: other.studentProfileId }),
      );
      // An answer in the name of the other institute's member.
      const ownId = await raise(client, own);
      await expectRefused(client, /grievances_resolved_by_membership_id_tenant_fkey/, RESOLVE, [
        ownId,
        'An answer signed by a stranger.',
        other.staff.membershipId,
        own.staff.userId,
      ]);

      await become(client, 'roviq_admin');
      expect(await snapshot(client, foreignId)).toEqual(before);
    });
  });

  it('should refuse changing what was raised, through the table and through the view', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      await asInstitute(client, institute.tenantId);
      const id = await raise(client, institute);
      const before = await snapshot(client, id);

      const changes: Record<string, string> = {
        description: "'A different text of more than twenty characters.'",
        category: "'OTHER'",
        grievance_number: "'GRV-000009'",
        raised_by_membership_id: `'${institute.staff.membershipId}'`,
        student_profile_id: 'NULL',
        due_at: "now() + interval '900 days'",
        tenant_id: 'tenant_id',
        created_at: 'now()',
        created_by: 'updated_by',
        deleted_at: 'now()',
        deleted_by: 'updated_by',
        id: 'uuidv7()',
      };
      for (const [column, value] of Object.entries(changes)) {
        await expectRefused(
          client,
          /permission denied for table grievances/,
          `UPDATE grievances SET ${column} = ${value} WHERE id = $1`,
          [id],
        );
      }
      await expectRefused(
        client,
        DENIED,
        "UPDATE grievances_live SET description = 'A different text of more than twenty characters.' WHERE id = $1",
        [id],
      );
      expect(await snapshot(client, id)).toEqual(before);
    });
  });

  it('should refuse deleting a grievance, hard or soft', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      await asInstitute(client, institute.tenantId);
      const id = await raise(client, institute);

      await expectRefused(client, DENIED, 'DELETE FROM grievances WHERE id = $1', [id]);
      await expectRefused(client, DENIED, 'DELETE FROM grievances_live WHERE id = $1', [id]);
      await expectRefused(
        client,
        DENIED,
        'UPDATE grievances SET deleted_at = now(), deleted_by = $2 WHERE id = $1',
        [id, institute.staff.userId],
      );
      expect(await snapshot(client, id)).toHaveLength(1);
    });
  });
});

describe('grievances: a grievance only moves forward, for every role', () => {
  it.each(['roviq_app', 'roviq_admin'] as const)('should refuse reopening as %s', async (role) => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      const act = () =>
        role === 'roviq_app'
          ? asInstitute(client, institute.tenantId)
          : become(client, 'roviq_admin');
      await act();
      const started = await raise(client, institute, { number: 'GRV-000001' });
      const answered = await raise(client, institute, { number: 'GRV-000002' });
      await client.query(START, [started, institute.staff.userId]);
      await client.query(RESOLVE, [
        answered,
        'The first answer.',
        institute.staff.membershipId,
        institute.staff.userId,
      ]);
      const before = [await snapshot(client, started), await snapshot(client, answered)];

      await expectRefused(client, GUARD, REOPEN, [started, 'OPEN', institute.staff.userId]);
      await expectRefused(client, GUARD, REOPEN, [answered, 'OPEN', institute.staff.userId]);
      await expectRefused(client, GUARD, REOPEN, [answered, 'IN_PROGRESS', institute.staff.userId]);
      // The answer of a resolved grievance is final too.
      await expectRefused(
        client,
        GUARD,
        "UPDATE grievances SET response = 'A second answer.' WHERE id = $1",
        [answered],
      );
      await expectRefused(
        client,
        GUARD,
        'UPDATE grievances SET resolved_by_membership_id = $2 WHERE id = $1',
        [answered, institute.raiser.membershipId],
      );
      await expectRefused(
        client,
        GUARD,
        "UPDATE grievances SET resolved_at = resolved_at + interval '1 day' WHERE id = $1",
        [answered],
      );

      expect([await snapshot(client, started), await snapshot(client, answered)]).toEqual(before);
    });
  });

  it.each(['IN_PROGRESS', 'RESOLVED'])(
    'should refuse a grievance that starts as %s',
    async (status) => {
      await inRolledBackTx(pool, async (client) => {
        const institute = await createInstitute(client);
        await asInstitute(client, institute.tenantId);
        await expectRefused(client, GUARD, RAISE, raiseParams(institute, { status }));
      });
    },
  );
});

describe('grievances: what a row must hold', () => {
  it('should hold the answer, its time and its author exactly when resolved', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      await asInstitute(client, institute.tenantId);
      const id = await raise(client, institute);
      const refused = (set: string) =>
        expectRefused(
          client,
          /chk_grievance_resolved/,
          `UPDATE grievances SET ${set} WHERE id = $1`,
          [id],
        );

      await refused("status = 'RESOLVED'");
      await refused("status = 'RESOLVED', response = 'An answer.'");
      await refused("status = 'RESOLVED', response = 'An answer.', resolved_at = now()");
      await refused("response = 'An answer before it is resolved.'");
      await refused('resolved_at = now()');
      await refused(`resolved_by_membership_id = '${institute.staff.membershipId}'`);
    });
  });

  it('should bound the text, the answer, the number and the due time', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      await asInstitute(client, institute.tenantId);
      const attempt = (pattern: RegExp, options: Raise) =>
        expectRefused(client, pattern, RAISE, raiseParams(institute, options));

      await attempt(/chk_grievance_description_length/, { description: 'x'.repeat(19) });
      await attempt(/chk_grievance_description_length/, { description: 'x'.repeat(2001) });
      await attempt(/chk_grievance_number/, { number: 'GRV-1' });
      await attempt(/chk_grievance_number/, { number: 'ENQ-000001' });
      await attempt(/chk_grievance_due_after_raised/, { dueAt: '-1 day' });

      const id = await raise(client, institute, { description: 'x'.repeat(2000) });
      await expectRefused(client, /chk_grievance_response_length/, RESOLVE, [
        id,
        'x'.repeat(2001),
        institute.staff.membershipId,
        institute.staff.userId,
      ]);
      await expectRefused(client, /chk_grievance_response_length/, RESOLVE, [
        id,
        '',
        institute.staff.membershipId,
        institute.staff.userId,
      ]);
    });
  });

  it('should keep a number unique in an institute and free in another', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      await raise(client, own, { number: 'GRV-000007' });
      await raise(client, other, { number: 'GRV-000007' });

      await asInstitute(client, own.tenantId);
      await expectRefused(
        client,
        /uq_grievances_tenant_number/,
        RAISE,
        raiseParams(own, { number: 'GRV-000007' }),
      );
    });
  });
});

describe('grievances: the reseller and person roles hold nothing', () => {
  it("should refuse a reseller reading or writing its own institute's grievances", async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      const id = await raise(client, institute);

      await asReseller(client, ROVIQ_DIRECT);
      await expectRefused(client, DENIED, 'SELECT id FROM grievances');
      await expectRefused(client, DENIED, 'SELECT id FROM grievances_live');
      await expectRefused(client, DENIED, RAISE, raiseParams(institute, { number: 'GRV-000002' }));
      await expectRefused(client, DENIED, START, [id, institute.staff.userId]);
      await expectRefused(client, DENIED, 'DELETE FROM grievances WHERE id = $1', [id]);
    });
  });

  it('should hold no privilege on the table or the view, not on one column either', async () => {
    await inRolledBackTx(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT r.role, t.relation, p.privilege
           FROM unnest(ARRAY['roviq_reseller', 'roviq_user']) AS r(role),
                unnest(ARRAY['grievances', 'grievances_live']) AS t(relation),
                unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p(privilege)
          WHERE has_any_column_privilege(r.role, t.relation, p.privilege)
             OR has_table_privilege(r.role, t.relation, 'DELETE')`,
      );
      expect(rows).toEqual([]);
    });
  });

  it('should refuse a signed-in person reading or writing grievances, their own included', async () => {
    await inRolledBackTx(pool, async (client) => {
      const institute = await createInstitute(client);
      const id = await raise(client, institute);

      await client.query('SET LOCAL ROLE roviq_user');
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [
        institute.raiser.userId,
      ]);
      await expectRefused(client, DENIED, 'SELECT id FROM grievances');
      await expectRefused(client, DENIED, 'SELECT id FROM grievances_live');
      await expectRefused(client, DENIED, RAISE, raiseParams(institute, { number: 'GRV-000002' }));
      await expectRefused(client, DENIED, START, [id, institute.raiser.userId]);
    });
  });
});

describe('the grievance contact of an institute', () => {
  const CONTACT = JSON.stringify({ name: 'Asha Verma', email: 'office@example.in', phone: null });
  const SET_CONTACT = `UPDATE institute_configs
       SET grievance_contact = $2::jsonb, updated_by = $3 WHERE tenant_id = $1`;

  it("should let an institute set its own contact and not another institute's", async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      for (const { tenantId } of [own, other]) {
        await client.query(
          'INSERT INTO institute_configs (tenant_id, created_by, updated_by) VALUES ($1, $2, $2)',
          [tenantId, SYSTEM],
        );
      }

      await asInstitute(client, own.tenantId);
      const mine = await client.query(SET_CONTACT, [own.tenantId, CONTACT, own.staff.userId]);
      expect(mine.rowCount).toBe(1);
      const theirs = await client.query(SET_CONTACT, [other.tenantId, CONTACT, own.staff.userId]);
      expect(theirs.rowCount).toBe(0);
      const read = await client.query(
        'SELECT tenant_id, grievance_contact FROM institute_configs_live',
      );
      expect(read.rows).toEqual([
        {
          tenant_id: own.tenantId,
          grievance_contact: { name: 'Asha Verma', email: 'office@example.in', phone: null },
        },
      ]);

      await become(client, 'roviq_admin');
      const untouched = await client.query(
        'SELECT grievance_contact FROM institute_configs WHERE tenant_id = $1',
        [other.tenantId],
      );
      expect(untouched.rows).toEqual([{ grievance_contact: null }]);
    });
  });
});
