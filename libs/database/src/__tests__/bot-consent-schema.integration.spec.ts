/**
 * M7 Bot Profiles, Consent Records & Privacy Notices Integration Tests.
 *
 * Verifies: bot_profiles, consent_records (append-only), privacy_notices —
 * CHECK constraints, UNIQUE constraints, append-only enforcement, FORCE RLS.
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

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';
/** A language no seed publishes a notice in, so an active notice here meets no seeded one. */
const SPEC_LANGUAGE = 'mr';

let superPool: pg.Pool;

beforeAll(async () => {
  superPool = new pg.Pool({ connectionString: SUPERUSER_URL, max: 3 });
  const res = await superPool.query('SELECT 1 as ok');
  expect(res.rows[0].ok).toBe(1);
});

afterAll(async () => {
  await superPool.end();
});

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

/** Create a student profile with its required membership. Returns studentProfileId. */
async function createStudentProfile(
  client: pg.PoolClient,
  profileId: string,
  memId: string,
  userId: string,
  tenantId: string,
  roleId: string,
  admissionNumber: string,
): Promise<string> {
  await createMembership(client, memId, userId, tenantId, roleId);
  await client.query(
    `INSERT INTO student_profiles (id, user_id, membership_id, tenant_id, admission_number, admission_date, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, '2025-04-01', $2, $2)`,
    [profileId, userId, memId, tenantId, admissionNumber],
  );
  return profileId;
}

/** Create a guardian profile with its required membership. Returns guardianProfileId. */
async function createGuardianProfile(
  client: pg.PoolClient,
  profileId: string,
  memId: string,
  userId: string,
  tenantId: string,
  roleId: string,
): Promise<string> {
  await createMembership(client, memId, userId, tenantId, roleId);
  await client.query(
    `INSERT INTO guardian_profiles (id, user_id, membership_id, tenant_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $2, $2)`,
    [profileId, userId, memId, tenantId],
  );
  return profileId;
}

/**
 * Store a privacy notice as the owner, with the institute's next version number. Inactive
 * unless asked: the institute may already have an active notice in this language.
 */
async function createPrivacyNotice(
  client: pg.PoolClient,
  tenantId: string,
  options: { language?: string; isActive?: boolean } = {},
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO privacy_notices
       (tenant_id, notice_version, language, content, is_active, published_at, created_by, updated_by)
     SELECT $1::uuid, COALESCE(max(notice_version), 0) + 1, $2::varchar, 'Notice text of a database spec',
            $3::boolean, now(), $4::uuid, $4::uuid
       FROM privacy_notices WHERE tenant_id = $1::uuid
     RETURNING id`,
    [tenantId, options.language ?? 'en', options.isActive ?? false, SYSTEM_USER],
  );
  const id = res.rows[0]?.id;
  if (!id) throw new Error('the privacy notice was not stored');
  return id;
}

// ── consent_records: INSERT as roviq_app succeeds ───────────

describe('M7: consent_records append-only enforcement', () => {
  it('INSERT as roviq_app with correct tenant succeeds', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-bc01-0001-0001-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-bc01-0001-0001-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const studentProfileId = await createStudentProfile(
        client,
        'ffffffff-c001-0001-0001-000000000001',
        'ffffffff-c001-0001-0001-000000000010',
        testUser1,
        SEED.INSTITUTE_1,
        roleId,
        'CONSENT-S001',
      );

      const guardianProfileId = await createGuardianProfile(
        client,
        'ffffffff-c001-0001-0001-000000000002',
        'ffffffff-c001-0001-0001-000000000020',
        testUser2,
        SEED.INSTITUTE_1,
        roleId,
      );
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1);

      // Switch to roviq_app with tenant context
      await client.query('SET LOCAL ROLE roviq_app');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        SEED.INSTITUTE_1,
      ]);

      const consentId = 'ffffffff-c001-0001-0001-000000000099';
      await client.query(
        `INSERT INTO consent_records (id, tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, privacy_notice_id)
         VALUES ($1, $2, $3, $4, 'ACADEMIC_DATA_PROCESSING', true, now(), $5)`,
        [consentId, SEED.INSTITUTE_1, guardianProfileId, studentProfileId, noticeId],
      );

      const res = await client.query(
        'SELECT id, purpose, is_granted FROM consent_records WHERE id = $1',
        [consentId],
      );
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0].purpose).toBe('ACADEMIC_DATA_PROCESSING');
      expect(res.rows[0].is_granted).toBe(true);
    });
  });

  it('UPDATE as roviq_app is blocked (permission denied / policy violation)', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-bc02-0001-0001-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-bc02-0001-0001-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const studentProfileId = await createStudentProfile(
        client,
        'ffffffff-c002-0001-0001-000000000001',
        'ffffffff-c002-0001-0001-000000000010',
        testUser1,
        SEED.INSTITUTE_1,
        roleId,
        'CONSENT-S002',
      );

      const guardianProfileId = await createGuardianProfile(
        client,
        'ffffffff-c002-0001-0001-000000000002',
        'ffffffff-c002-0001-0001-000000000020',
        testUser2,
        SEED.INSTITUTE_1,
        roleId,
      );
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1);

      // Insert as superuser first
      const consentId = 'ffffffff-c002-0001-0001-000000000099';
      await client.query(
        `INSERT INTO consent_records (id, tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, privacy_notice_id)
         VALUES ($1, $2, $3, $4, 'PHOTO_VIDEO_MARKETING', true, now(), $5)`,
        [consentId, SEED.INSTITUTE_1, guardianProfileId, studentProfileId, noticeId],
      );

      // Switch to roviq_app with tenant context
      await client.query('SET LOCAL ROLE roviq_app');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        SEED.INSTITUTE_1,
      ]);

      // The role holds no UPDATE on the table: a consent record is never changed.
      await expect(
        client.query('UPDATE consent_records SET is_granted = false WHERE id = $1', [consentId]),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it('DELETE as roviq_app is blocked (permission denied / policy violation)', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-bc03-0001-0001-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-bc03-0001-0001-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const studentProfileId = await createStudentProfile(
        client,
        'ffffffff-c003-0001-0001-000000000001',
        'ffffffff-c003-0001-0001-000000000010',
        testUser1,
        SEED.INSTITUTE_1,
        roleId,
        'CONSENT-S003',
      );

      const guardianProfileId = await createGuardianProfile(
        client,
        'ffffffff-c003-0001-0001-000000000002',
        'ffffffff-c003-0001-0001-000000000020',
        testUser2,
        SEED.INSTITUTE_1,
        roleId,
      );
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1);

      // Insert as superuser first
      const consentId = 'ffffffff-c003-0001-0001-000000000099';
      await client.query(
        `INSERT INTO consent_records (id, tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, privacy_notice_id)
         VALUES ($1, $2, $3, $4, 'WHATSAPP_COMMUNICATION', true, now(), $5)`,
        [consentId, SEED.INSTITUTE_1, guardianProfileId, studentProfileId, noticeId],
      );

      // Switch to roviq_app with tenant context
      await client.query('SET LOCAL ROLE roviq_app');
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [
        SEED.INSTITUTE_1,
      ]);

      // The role holds no DELETE on the table: a consent record is never removed.
      await expect(
        client.query('DELETE FROM consent_records WHERE id = $1', [consentId]),
      ).rejects.toThrow(/permission denied/);
    });
  });

  it('same guardian+student+purpose can have multiple rows (grant then withdraw)', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-bc04-0001-0001-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-bc04-0001-0001-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);

      const studentProfileId = await createStudentProfile(
        client,
        'ffffffff-c004-0001-0001-000000000001',
        'ffffffff-c004-0001-0001-000000000010',
        testUser1,
        SEED.INSTITUTE_1,
        roleId,
        'CONSENT-S004',
      );

      const guardianProfileId = await createGuardianProfile(
        client,
        'ffffffff-c004-0001-0001-000000000002',
        'ffffffff-c004-0001-0001-000000000020',
        testUser2,
        SEED.INSTITUTE_1,
        roleId,
      );
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1);

      // First row: grant consent
      await client.query(
        `INSERT INTO consent_records (id, tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, privacy_notice_id)
         VALUES ($1, $2, $3, $4, 'AADHAAR_COLLECTION', true, now(), $5)`,
        [
          'ffffffff-c004-0001-0001-000000000091',
          SEED.INSTITUTE_1,
          guardianProfileId,
          studentProfileId,
          noticeId,
        ],
      );

      // Second row: withdraw consent (same guardian, student, purpose)
      await client.query(
        `INSERT INTO consent_records (id, tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, withdrawn_at, privacy_notice_id)
         VALUES ($1, $2, $3, $4, 'AADHAAR_COLLECTION', false, now(), $5)`,
        [
          'ffffffff-c004-0001-0001-000000000092',
          SEED.INSTITUTE_1,
          guardianProfileId,
          studentProfileId,
          noticeId,
        ],
      );

      const res = await client.query(
        `SELECT id, is_granted FROM consent_records
         WHERE guardian_profile_id = $1 AND student_profile_id = $2 AND purpose = 'AADHAAR_COLLECTION'
         ORDER BY created_at`,
        [guardianProfileId, studentProfileId],
      );

      expect(res.rows).toHaveLength(2);
      expect(res.rows[0].is_granted).toBe(true);
      expect(res.rows[1].is_granted).toBe(false);
    });
  });

  it('accepts only the upper snake purposes and verification methods (ROV-227)', async () => {
    await inTransaction(async (client) => {
      const testUser1 = await createTestUser(client, 'eeeeeeee-bc05-0001-0001-000000000001');
      const testUser2 = await createTestUser(client, 'eeeeeeee-bc05-0001-0001-000000000002');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const studentProfileId = await createStudentProfile(
        client,
        'ffffffff-c005-0001-0001-000000000001',
        'ffffffff-c005-0001-0001-000000000010',
        testUser1,
        SEED.INSTITUTE_1,
        roleId,
        'CONSENT-S005',
      );
      const guardianProfileId = await createGuardianProfile(
        client,
        'ffffffff-c005-0001-0001-000000000002',
        'ffffffff-c005-0001-0001-000000000020',
        testUser2,
        SEED.INSTITUTE_1,
        roleId,
      );
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1);
      const insert = (purpose: string, method: string | null) =>
        client.query(
          `INSERT INTO consent_records (tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, verification_method, privacy_notice_id)
           VALUES ($1, $2, $3, $4, true, now(), $5, $6)`,
          [SEED.INSTITUTE_1, guardianProfileId, studentProfileId, purpose, method, noticeId],
        );
      // A refused statement aborts the transaction, so each attempt runs in a savepoint.
      const refused = async (purpose: string, method: string | null, constraint: RegExp) => {
        await client.query('SAVEPOINT attempt');
        await expect(insert(purpose, method)).rejects.toThrow(constraint);
        await client.query('ROLLBACK TO SAVEPOINT attempt');
      };

      await refused('academic_data_processing', null, /chk_consent_purpose/);
      await refused(
        'ACADEMIC_DATA_PROCESSING',
        'school_erp_verified_account',
        /chk_verification_method/,
      );
      await refused('ACADEMIC_DATA_PROCESSING', 'in_person_id_check', /chk_verification_method/);

      await insert('ACADEMIC_DATA_PROCESSING', 'INSTITUTE_ERP_VERIFIED_ACCOUNT');
      const res = await client.query(
        'SELECT purpose, verification_method FROM consent_records WHERE guardian_profile_id = $1',
        [guardianProfileId],
      );
      expect(res.rows).toEqual([
        {
          purpose: 'ACADEMIC_DATA_PROCESSING',
          verification_method: 'INSTITUTE_ERP_VERIFIED_ACCOUNT',
        },
      ]);
    });
  });
});

// ── bot_profiles: bot_type CHECK constraint ─────────────────

describe('M7: bot_profiles CHECK constraints', () => {
  it("rejects invalid bot_type 'spam_bot'", async () => {
    await inTransaction(async (client) => {
      const testUser = await createTestUser(client, 'eeeeeeee-bc05-0001-0001-000000000001');
      const roleId = await findRole(client, SEED.INSTITUTE_1);
      const memId = 'ffffffff-b001-0001-0001-000000000010';
      await createMembership(client, memId, testUser, SEED.INSTITUTE_1, roleId);

      const err = await client
        .query(
          `INSERT INTO bot_profiles (id, user_id, membership_id, bot_type, tenant_id, created_by, updated_by)
           VALUES ($1, $2, $3, 'spam_bot', $4, $2, $2)`,
          ['ffffffff-b001-0001-0001-000000000001', testUser, memId, SEED.INSTITUTE_1],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/invalid input value for enum/i);
    });
  });
});

// ── privacy_notices: UNIQUE(tenant_id, notice_version, language) ───

describe('M7: privacy_notices UNIQUE(tenant_id, notice_version, language)', () => {
  it('duplicate version+language for same tenant fails', async () => {
    await inTransaction(async (client) => {
      const first = await createPrivacyNotice(client, SEED.INSTITUTE_1, {
        language: SPEC_LANGUAGE,
        isActive: true,
      });

      const err = await client
        .query(
          `INSERT INTO privacy_notices (tenant_id, notice_version, language, content, is_active, created_by, updated_by)
           SELECT tenant_id, notice_version, language, 'Duplicate notice', false, created_by, updated_by
             FROM privacy_notices WHERE id = $1`,
          [first],
        )
        .catch((e: Error) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(/uq_notice_version/);
    });
  });
});

// ── privacy notices and the consent records that name them (ROV-273) ───

describe('privacy notice rules for the institute role', () => {
  const asInstitute = async (client: pg.PoolClient, tenantId: string) => {
    await client.query('SET LOCAL ROLE roviq_app');
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
  };
  // A refused statement aborts the transaction, so each attempt runs in a savepoint.
  const refused = async (
    client: pg.PoolClient,
    pattern: RegExp,
    text: string,
    params: unknown[] = [],
  ) => {
    await client.query('SAVEPOINT attempt');
    await expect(client.query(text, params)).rejects.toThrow(pattern);
    await client.query('ROLLBACK TO SAVEPOINT attempt');
  };
  const INSERT_NOTICE = `INSERT INTO privacy_notices
       (tenant_id, notice_version, language, content, is_active, published_at, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`;
  const nextVersion = async (client: pg.PoolClient, tenantId: string): Promise<number> => {
    const res = await client.query<{ next: number }>(
      'SELECT COALESCE(max(notice_version), 0) + 1 AS next FROM privacy_notices WHERE tenant_id = $1',
      [tenantId],
    );
    return Number(res.rows[0]?.next);
  };

  async function consentParties(client: pg.PoolClient, tag: string) {
    const student = await createTestUser(client, `eeeeeeee-${tag}-0001-0001-000000000001`);
    const guardian = await createTestUser(client, `eeeeeeee-${tag}-0001-0001-000000000002`);
    const roleId = await findRole(client, SEED.INSTITUTE_1);
    const studentProfileId = await createStudentProfile(
      client,
      `ffffffff-${tag}-0001-0001-000000000001`,
      `ffffffff-${tag}-0001-0001-000000000010`,
      student,
      SEED.INSTITUTE_1,
      roleId,
      `NOTICE-${tag}`,
    );
    const guardianProfileId = await createGuardianProfile(
      client,
      `ffffffff-${tag}-0001-0001-000000000002`,
      `ffffffff-${tag}-0001-0001-000000000020`,
      guardian,
      SEED.INSTITUTE_1,
      roleId,
    );
    return { studentProfileId, guardianProfileId };
  }

  it('should refuse a consent record that names no privacy notice', async () => {
    await inTransaction(async (client) => {
      const { studentProfileId, guardianProfileId } = await consentParties(client, 'd001');
      await asInstitute(client, SEED.INSTITUTE_1);

      await refused(
        client,
        /null value in column "privacy_notice_id"/,
        `INSERT INTO consent_records (tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at)
         VALUES ($1, $2, $3, 'ACADEMIC_DATA_PROCESSING', true, now())`,
        [SEED.INSTITUTE_1, guardianProfileId, studentProfileId],
      );
      await refused(
        client,
        /null value in column "privacy_notice_id"/,
        `INSERT INTO consent_records (tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, withdrawn_at)
         VALUES ($1, $2, $3, 'ACADEMIC_DATA_PROCESSING', false, now())`,
        [SEED.INSTITUTE_1, guardianProfileId, studentProfileId],
      );
      const stored = await client.query(
        'SELECT 1 FROM consent_records WHERE guardian_profile_id = $1',
        [guardianProfileId],
      );
      expect(stored.rows).toHaveLength(0);
    });
  });

  it("should refuse a consent record that names another institute's privacy notice", async () => {
    await inTransaction(async (client) => {
      const { studentProfileId, guardianProfileId } = await consentParties(client, 'd002');
      const foreignNotice = await createPrivacyNotice(client, SEED.INSTITUTE_2);
      await asInstitute(client, SEED.INSTITUTE_1);

      await refused(
        client,
        /consent_records_privacy_notice_id_tenant_fkey/,
        `INSERT INTO consent_records (tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted, granted_at, privacy_notice_id)
         VALUES ($1, $2, $3, 'ACADEMIC_DATA_PROCESSING', true, now(), $4)`,
        [SEED.INSTITUTE_1, guardianProfileId, studentProfileId, foreignNotice],
      );
    });
  });

  it('should refuse every change to a stored notice except retiring it', async () => {
    await inTransaction(async (client) => {
      const noticeId = await createPrivacyNotice(client, SEED.INSTITUTE_1, {
        language: SPEC_LANGUAGE,
        isActive: true,
      });
      const read = () =>
        client.query(
          `SELECT notice_version, language, content, is_active, published_at, tenant_id,
                  created_at, created_by, deleted_at, deleted_by
             FROM privacy_notices WHERE id = $1`,
          [noticeId],
        );
      const before = (await read()).rows;
      expect(before).toHaveLength(1);
      await asInstitute(client, SEED.INSTITUTE_1);

      const changes: Record<string, string> = {
        content: "'Rewritten text'",
        notice_version: 'notice_version + 1',
        language: "'hi'",
        published_at: 'now()',
        tenant_id: 'tenant_id',
        created_at: 'now()',
        created_by: 'updated_by',
        deleted_at: 'now()',
        deleted_by: 'updated_by',
        id: 'uuidv7()',
      };
      for (const [column, value] of Object.entries(changes)) {
        await refused(
          client,
          /permission denied for table privacy_notices/,
          `UPDATE privacy_notices SET ${column} = ${value} WHERE id = $1`,
          [noticeId],
        );
      }
      // The live view checks the base table's column privileges as the caller.
      await refused(
        client,
        /permission denied for table privacy_notices/,
        "UPDATE privacy_notices_live SET content = 'Rewritten text' WHERE id = $1",
        [noticeId],
      );
      await refused(
        client,
        /permission denied for table privacy_notices/,
        'UPDATE privacy_notices_live SET deleted_at = now() WHERE id = $1',
        [noticeId],
      );
      await refused(
        client,
        /permission denied for table privacy_notices/,
        'DELETE FROM privacy_notices WHERE id = $1',
        [noticeId],
      );
      expect((await read()).rows).toEqual(before);

      const retired = await client.query(
        `UPDATE privacy_notices
            SET is_active = false, version = version + 1, updated_at = now(), updated_by = $2
          WHERE id = $1 RETURNING is_active, version`,
        [noticeId, SEED.USER_ADMIN],
      );
      expect(retired.rows).toEqual([{ is_active: false, version: 2 }]);
    });
  });

  it('should refuse making a retired notice active again, for every role', async () => {
    await inTransaction(async (client) => {
      const published = await createPrivacyNotice(client, SEED.INSTITUTE_1, {
        language: SPEC_LANGUAGE,
        isActive: true,
      });
      const neverActive = await createPrivacyNotice(client, SEED.INSTITUTE_1, {
        language: SPEC_LANGUAGE,
      });
      const REACTIVATE = `UPDATE privacy_notices
            SET is_active = true, version = version + 1, updated_at = now(), updated_by = $2
          WHERE id = $1`;
      const state = async () =>
        (
          await client.query(
            'SELECT id, is_active, version FROM privacy_notices WHERE id = ANY($1) ORDER BY id',
            [[published, neverActive]],
          )
        ).rows;

      await asInstitute(client, SEED.INSTITUTE_1);
      // An update that leaves the notice active, and the retiring itself, still pass.
      await client.query(
        'UPDATE privacy_notices SET is_active = true, updated_by = $2 WHERE id = $1',
        [published, SEED.USER_ADMIN],
      );
      const retired = await client.query(
        `UPDATE privacy_notices
            SET is_active = false, version = version + 1, updated_at = now(), updated_by = $2
          WHERE id = $1 RETURNING is_active`,
        [published, SEED.USER_ADMIN],
      );
      expect(retired.rows).toEqual([{ is_active: false }]);
      // So does an update that leaves a retired notice retired.
      await client.query(
        'UPDATE privacy_notices SET is_active = false, updated_by = $2 WHERE id = $1',
        [neverActive, SEED.USER_ADMIN],
      );
      const before = await state();

      for (const id of [published, neverActive]) {
        await refused(client, /privacy_notices_no_reactivation/, REACTIVATE, [id, SEED.USER_ADMIN]);
      }
      await client.query('RESET ROLE');
      await client.query('SET LOCAL ROLE roviq_admin');
      for (const id of [published, neverActive]) {
        await refused(client, /privacy_notices_no_reactivation/, REACTIVATE, [id, SEED.USER_ADMIN]);
      }
      // The owner is held to the rule too.
      await client.query('RESET ROLE');
      await refused(client, /privacy_notices_no_reactivation/, REACTIVATE, [
        published,
        SEED.USER_ADMIN,
      ]);

      expect(await state()).toEqual(before);
    });
  });

  it('should let the institute role publish a new version over the active one in one transaction', async () => {
    await inTransaction(async (client) => {
      await asInstitute(client, SEED.INSTITUTE_1);
      const version = await nextVersion(client, SEED.INSTITUTE_1);
      const publish = (noticeVersion: number, content: string) =>
        client.query<{ id: string }>(INSERT_NOTICE, [
          SEED.INSTITUTE_1,
          noticeVersion,
          SPEC_LANGUAGE,
          content,
          true,
          new Date(),
          SEED.USER_ADMIN,
        ]);
      const first = (await publish(version, 'First text')).rows[0]?.id;

      // Publishing without retiring the active notice of the language is refused.
      await refused(client, /uq_privacy_notice_active/, INSERT_NOTICE, [
        SEED.INSTITUTE_1,
        version + 1,
        SPEC_LANGUAGE,
        'Second text',
        true,
        new Date(),
        SEED.USER_ADMIN,
      ]);

      await client.query(
        `UPDATE privacy_notices
            SET is_active = false, version = version + 1, updated_at = now(), updated_by = $2
          WHERE tenant_id = $1 AND language = $3 AND is_active`,
        [SEED.INSTITUTE_1, SEED.USER_ADMIN, SPEC_LANGUAGE],
      );
      const second = (await publish(version + 1, 'Second text')).rows[0]?.id;

      const rows = await client.query(
        `SELECT id, notice_version, content, is_active FROM privacy_notices
          WHERE tenant_id = $1 AND language = $2 AND notice_version >= $3 ORDER BY notice_version`,
        [SEED.INSTITUTE_1, SPEC_LANGUAGE, version],
      );
      expect(rows.rows).toEqual([
        { id: first, notice_version: version, content: 'First text', is_active: false },
        { id: second, notice_version: version + 1, content: 'Second text', is_active: true },
      ]);
    });
  });

  it('should allow one active notice per language and any number of retired ones', async () => {
    await inTransaction(async (client) => {
      await createPrivacyNotice(client, SEED.INSTITUTE_1, {
        language: SPEC_LANGUAGE,
        isActive: true,
      });
      await asInstitute(client, SEED.INSTITUTE_1);
      const version = await nextVersion(client, SEED.INSTITUTE_1);
      const insert = (noticeVersion: number, language: string, isActive: boolean) => [
        SEED.INSTITUTE_1,
        noticeVersion,
        language,
        'Notice text',
        isActive,
        new Date(),
        SEED.USER_ADMIN,
      ];

      await refused(
        client,
        /uq_privacy_notice_active/,
        INSERT_NOTICE,
        insert(version, SPEC_LANGUAGE, true),
      );
      // A retired notice of the same language, and an active one of another language, are fine.
      await client.query(INSERT_NOTICE, insert(version, SPEC_LANGUAGE, false));
      await client.query(INSERT_NOTICE, insert(version, 'gu', true));
    });
  });

  it('should refuse an active notice that has no publish time', async () => {
    await inTransaction(async (client) => {
      await asInstitute(client, SEED.INSTITUTE_1);
      const version = await nextVersion(client, SEED.INSTITUTE_1);
      const values = (isActive: boolean) => [
        SEED.INSTITUTE_1,
        version,
        SPEC_LANGUAGE,
        'Notice text',
        isActive,
        null,
        SEED.USER_ADMIN,
      ];

      await refused(client, /chk_privacy_notice_published/, INSERT_NOTICE, values(true));
      const draft = await client.query<{ id: string }>(INSERT_NOTICE, values(false));
      expect(draft.rows).toHaveLength(1);
    });
  });
});

// ── FORCE RLS checks ────────────────────────────────────────

describe('M7: FORCE RLS on all 3 tables', () => {
  const tables = ['bot_profiles', 'consent_records', 'privacy_notices'];

  for (const tableName of tables) {
    it(`${tableName} has FORCE ROW LEVEL SECURITY`, async () => {
      const res = await superPool.query(
        'SELECT relforcerowsecurity FROM pg_class WHERE relname = $1',
        [tableName],
      );
      if (res.rows.length > 0) {
        expect(res.rows[0].relforcerowsecurity).toBe(true);
      }
    });
  }
});
