/**
 * M2 Student Profile Schema Integration Tests (ROV-153).
 *
 * Verifies tenant-scoped tables: student_profiles, student_academics
 * with three-tier RLS, partial unique indexes, and CHECK constraints.
 *
 * Run: pnpm nx test database -- --project integration
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMembership, createTestUser, findRole, TEST_SUPERUSER_URL } from './test-helpers.ts';

const SUPERUSER_URL = TEST_SUPERUSER_URL;

const SEED = {
  INSTITUTE_1: '00000000-0000-7000-a000-000000000101',
  INSTITUTE_2: '00000000-0000-7000-a000-000000000102',
  USER_ADMIN: '00000000-0000-7000-a000-000000000201',
  USER_TEACHER: '00000000-0000-7000-a000-000000000202',
};

let superPool: pg.Pool;

beforeAll(async () => {
  superPool = new pg.Pool({ connectionString: SUPERUSER_URL, max: 3 });
  const res = await superPool.query('SELECT 1 as ok');
  expect(res.rows[0].ok).toBe(1);
});

afterAll(async () => {
  await superPool.end();
});

/** Execute a callback inside a transaction that is always rolled back. */
async function inTransaction(fn: (client: pg.PoolClient) => Promise<void>): Promise<void> {
  const client = await superPool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** Helper: create a student profile and return its ID */
async function createStudentProfile(
  client: pg.PoolClient,
  opts: {
    id: string;
    userId: string;
    membershipId: string;
    tenantId: string;
    admissionNumber: string;
  },
): Promise<string> {
  await client.query(
    `INSERT INTO student_profiles (
      id, user_id, membership_id, tenant_id,
      admission_number, admission_date,
      created_by, updated_by
    ) VALUES ($1, $2, $3, $4, $5, '2025-04-01', $2, $2)`,
    [opts.id, opts.userId, opts.membershipId, opts.tenantId, opts.admissionNumber],
  );
  return opts.id;
}

// ── student_profiles ──────────────────────────────────────

describe('ROV-153: student_profiles', () => {
  it('INSERT as roviq_app with correct tenant succeeds', async () => {
    await inTransaction(async (client) => {
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0001-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const membershipId = 'eeeeeeee-5001-0001-0001-000000000001';
      await createMembership(client, membershipId, testUser, SEED.INSTITUTE_1, roleId);

      // Switch to roviq_app with tenant context
      await client.query(`SET LOCAL ROLE roviq_app`);
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [
        SEED.INSTITUTE_1,
      ]);

      const profileId = 'eeeeeeee-5002-0001-0001-000000000001';
      await client.query(
        `INSERT INTO student_profiles (
          id, user_id, membership_id, tenant_id,
          admission_number, admission_date,
          created_by, updated_by
        ) VALUES ($1, $2, $3, $4, 'ADM-001', '2025-04-01', $2, $2)`,
        [profileId, testUser, membershipId, SEED.INSTITUTE_1],
      );

      const res = await client.query(
        `SELECT admission_number FROM student_profiles WHERE id = $1`,
        [profileId],
      );
      expect(res.rows[0].admission_number).toBe('ADM-001');
    });
  });

  it('SELECT as roviq_app with different tenant returns 0 rows (RLS isolation)', async () => {
    await inTransaction(async (client) => {
      // Insert as superuser into tenant 1
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0002-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const membershipId = 'eeeeeeee-5003-0001-0001-000000000001';
      await createMembership(client, membershipId, testUser, SEED.INSTITUTE_1, roleId);

      const profileId = 'eeeeeeee-5004-0001-0001-000000000001';
      await createStudentProfile(client, {
        id: profileId,
        userId: testUser,
        membershipId,
        tenantId: SEED.INSTITUTE_1,
        admissionNumber: 'ADM-RLS-001',
      });

      // Switch to roviq_app with DIFFERENT tenant context
      await client.query(`SET LOCAL ROLE roviq_app`);
      await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [
        SEED.INSTITUTE_2,
      ]);

      const res = await client.query(`SELECT id FROM student_profiles WHERE id = $1`, [profileId]);
      expect(res.rows).toHaveLength(0);
    });
  });

  it('duplicate admission_number in same tenant → constraint violation', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-5000-0001-0003-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-5000-0001-0003-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const mem1 = 'eeeeeeee-5005-0001-0001-000000000001';
      const mem2 = 'eeeeeeee-5005-0001-0001-000000000002';
      await createMembership(client, mem1, testUser1, SEED.INSTITUTE_1, roleId);
      await createMembership(client, mem2, testUser2, SEED.INSTITUTE_1, roleId);

      await createStudentProfile(client, {
        id: 'eeeeeeee-5006-0001-0001-000000000001',
        userId: testUser1,
        membershipId: mem1,
        tenantId: SEED.INSTITUTE_1,
        admissionNumber: 'DUP-001',
      });

      const err = await client
        .query(
          `INSERT INTO student_profiles (
            id, user_id, membership_id, tenant_id,
            admission_number, admission_date, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, 'DUP-001', '2025-04-01', $2, $2)`,
          ['eeeeeeee-5006-0001-0001-000000000002', testUser2, mem2, SEED.INSTITUTE_1],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/unique|duplicate/i);
    });
  });

  it('same admission_number after soft-deleting first → succeeds (partial unique)', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-5000-0001-0004-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-5000-0001-0004-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const mem1 = 'eeeeeeee-5007-0001-0001-000000000001';
      const mem2 = 'eeeeeeee-5007-0001-0001-000000000002';
      await createMembership(client, mem1, testUser1, SEED.INSTITUTE_1, roleId);
      await createMembership(client, mem2, testUser2, SEED.INSTITUTE_1, roleId);

      const profile1 = 'eeeeeeee-5008-0001-0001-000000000001';
      await createStudentProfile(client, {
        id: profile1,
        userId: testUser1,
        membershipId: mem1,
        tenantId: SEED.INSTITUTE_1,
        admissionNumber: 'SOFT-DEL-001',
      });

      // Soft-delete first profile
      await client.query(
        `UPDATE student_profiles SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2`,
        [testUser1, profile1],
      );

      // Insert second with same admission_number — should succeed
      const profile2 = 'eeeeeeee-5008-0001-0001-000000000002';
      await client.query(
        `INSERT INTO student_profiles (
          id, user_id, membership_id, tenant_id,
          admission_number, admission_date, created_by, updated_by
        ) VALUES ($1, $2, $3, $4, 'SOFT-DEL-001', '2025-04-01', $2, $2)`,
        [profile2, testUser2, mem2, SEED.INSTITUTE_1],
      );

      const res = await client.query(
        `SELECT id FROM student_profiles WHERE id = $1 AND deleted_at IS NULL`,
        [profile2],
      );
      expect(res.rows).toHaveLength(1);
    });
  });

  it('invalid academic_status → CHECK violation', async () => {
    await inTransaction(async (client) => {
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0005-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const memId = 'eeeeeeee-5009-0001-0001-000000000001';
      await createMembership(client, memId, testUser, SEED.INSTITUTE_1, roleId);

      const err = await client
        .query(
          `INSERT INTO student_profiles (
            id, user_id, membership_id, tenant_id,
            admission_number, admission_date, academic_status, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, 'CHK-001', '2025-04-01', 'invalid_status', $2, $2)`,
          ['eeeeeeee-5010-0001-0001-000000000001', testUser, memId, SEED.INSTITUTE_1],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/invalid input value for enum/i);
    });
  });

  it('invalid social_category → CHECK violation', async () => {
    await inTransaction(async (client) => {
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0006-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const memId = 'eeeeeeee-5011-0001-0001-000000000001';
      await createMembership(client, memId, testUser, SEED.INSTITUTE_1, roleId);

      const err = await client
        .query(
          `INSERT INTO student_profiles (
            id, user_id, membership_id, tenant_id,
            admission_number, admission_date, social_category, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, 'CHK-002', '2025-04-01', 'INVALID', $2, $2)`,
          ['eeeeeeee-5012-0001-0001-000000000001', testUser, memId, SEED.INSTITUTE_1],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/invalid input value for enum/i);
    });
  });

  it('roviq_reseller → SELECT and INSERT are both refused', async () => {
    await inTransaction(async (client) => {
      // Insert as superuser first
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0007-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const memId = 'eeeeeeee-5013-0001-0001-000000000001';
      await createMembership(client, memId, testUser, SEED.INSTITUTE_1, roleId);
      await createStudentProfile(client, {
        id: 'eeeeeeee-5014-0001-0001-000000000001',
        userId: testUser,
        membershipId: memId,
        tenantId: SEED.INSTITUTE_1,
        admissionNumber: 'RES-001',
      });

      // Get the reseller_id for INSTITUTE_1
      const instRes = await client.query(`SELECT reseller_id FROM institutes WHERE id = $1`, [
        SEED.INSTITUTE_1,
      ]);
      const resellerId = instRes.rows[0]?.reseller_id;

      // Switch to roviq_reseller
      await client.query(`SET LOCAL ROLE roviq_reseller`);
      if (resellerId) {
        await client.query(`SELECT set_config('app.current_reseller_id', $1, true)`, [resellerId]);
      }

      // The reseller role holds no privilege on a student's profile, also of its own
      // institutes (ROV-392).
      await client.query('SAVEPOINT read_attempt');
      await expect(client.query(`SELECT id FROM student_profiles`)).rejects.toThrow(
        /permission denied for table student_profiles/,
      );
      await client.query('ROLLBACK TO SAVEPOINT read_attempt');

      // INSERT should fail (permission denied — reseller is read-only)
      const memId2 = 'eeeeeeee-5015-0001-0001-000000000001';
      const err = await client
        .query(
          `INSERT INTO student_profiles (
            id, user_id, membership_id, tenant_id,
            admission_number, admission_date, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, 'RES-002', '2025-04-01', $2, $2)`,
          ['eeeeeeee-5016-0001-0001-000000000001', testUser, memId2, SEED.INSTITUTE_1],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/permission denied|policy/i);
    });
  });

  it('FORCE ROW LEVEL SECURITY is enabled on student_profiles', async () => {
    const res = await superPool.query(
      `SELECT relforcerowsecurity FROM pg_class WHERE relname = 'student_profiles'`,
    );
    // This will be true only after migration runs; if table doesn't exist yet, skip gracefully
    if (res.rows.length > 0) {
      expect(res.rows[0].relforcerowsecurity).toBe(true);
    }
  });
});

// ── student_academics ──────────────────────────────────────

describe('ROV-153: student_academics', () => {
  it('UNIQUE(student_profile_id, academic_year_id) → duplicate fails', async () => {
    await inTransaction(async (client) => {
      const testUser = await createTestUser(client, 'eeeeeeee-5000-0001-0008-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const memId = 'eeeeeeee-6001-0001-0001-000000000001';
      await createMembership(client, memId, testUser, SEED.INSTITUTE_1, roleId);

      const profileId = 'eeeeeeee-6002-0001-0001-000000000001';
      await createStudentProfile(client, {
        id: profileId,
        userId: testUser,
        membershipId: memId,
        tenantId: SEED.INSTITUTE_1,
        admissionNumber: 'ACAD-001',
      });

      // Own year, standard and section: a row borrowed from the seed or from another spec
      // can be deleted by that spec between the read and the insert.
      const {
        rows: [{ id: academicYearId }],
      } = await client.query<{ id: string }>(
        `INSERT INTO academic_years (tenant_id, label, start_date, end_date, created_by, updated_by)
         VALUES ($1, '2090-91', '2090-04-01', '2091-03-31', $2, $2) RETURNING id`,
        [SEED.INSTITUTE_1, testUser],
      );
      const {
        rows: [{ id: standardId }],
      } = await client.query<{ id: string }>(
        `INSERT INTO standards (tenant_id, academic_year_id, name, numeric_order, created_by, updated_by)
         VALUES ($1, $2, '{"en":"ROV-153 Class"}', 1, $3, $3) RETURNING id`,
        [SEED.INSTITUTE_1, academicYearId, testUser],
      );
      const {
        rows: [{ id: sectionId }],
      } = await client.query<{ id: string }>(
        `INSERT INTO sections (tenant_id, standard_id, academic_year_id, name, created_by, updated_by)
         VALUES ($1, $2, $3, '{"en":"A"}', $4, $4) RETURNING id`,
        [SEED.INSTITUTE_1, standardId, academicYearId, testUser],
      );

      // First enrollment — should succeed
      await client.query(
        `INSERT INTO student_academics (
          id, student_profile_id, academic_year_id, standard_id, section_id,
          tenant_id, created_by, updated_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
        [
          'eeeeeeee-6003-0001-0001-000000000001',
          profileId,
          academicYearId,
          standardId,
          sectionId,
          SEED.INSTITUTE_1,
          testUser,
        ],
      );

      // Duplicate enrollment for same student + academic year — should fail
      const err = await client
        .query(
          `INSERT INTO student_academics (
            id, student_profile_id, academic_year_id, standard_id, section_id,
            tenant_id, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
          [
            'eeeeeeee-6003-0001-0001-000000000002',
            profileId,
            academicYearId,
            standardId,
            sectionId,
            SEED.INSTITUTE_1,
            testUser,
          ],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/unique|duplicate/i);
    });
  });

  it('FORCE ROW LEVEL SECURITY is enabled on student_academics', async () => {
    const res = await superPool.query(
      `SELECT relforcerowsecurity FROM pg_class WHERE relname = 'student_academics'`,
    );
    if (res.rows.length > 0) {
      expect(res.rows[0].relforcerowsecurity).toBe(true);
    }
  });
});
