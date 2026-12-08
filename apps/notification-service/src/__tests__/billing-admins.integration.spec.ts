/**
 * Who receives an institute's billing notices, against the real test database: its active
 * members with the institute admin role, and nobody of another institute.
 */
import assert from 'node:assert/strict';
import { DefaultRoles } from '@roviq/common-types';
import {
  createDrizzleDb,
  type DrizzleDB,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import {
  cleanupTestInstitute,
  cleanupTestTeacher,
  createTestInstitute,
  createTestTeacher,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingReadDrizzleRepository } from '../repositories/billing-read.drizzle-repository.ts';

describe('recipients of billing notices (integration)', () => {
  let pool: pg.Pool;
  let db: DrizzleDB;
  let institute: TestInstitute;
  let otherInstitute: TestInstitute;
  let teacher: TestTeacher;
  let repo: BillingReadDrizzleRepository;

  /** The factory's admin role gets the name institute setup gives the real one. */
  async function nameAsDefaultAdmin(roleId: string): Promise<void> {
    await withAdmin(db, mkAdminCtx('test:billing-admins'), (tx) =>
      tx
        .update(roles)
        .set({ name: { en: DefaultRoles.InstituteAdmin }, updatedBy: SYSTEM_USER_ID })
        .where(eq(roles.id, roleId)),
    );
  }

  beforeAll(async () => {
    assert(process.env.DATABASE_URL_TEST);
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 3 });
    db = createDrizzleDb(pool);
    institute = await createTestInstitute(db);
    otherInstitute = await createTestInstitute(db);
    await nameAsDefaultAdmin(institute.roleId);
    await nameAsDefaultAdmin(otherInstitute.roleId);
    teacher = await createTestTeacher(db, institute.tenantId);
    repo = new BillingReadDrizzleRepository(db);
  });

  afterAll(async () => {
    if (teacher) await cleanupTestTeacher(db, teacher);
    if (institute) await cleanupTestInstitute(db, institute);
    if (otherInstitute) await cleanupTestInstitute(db, otherInstitute);
    await pool?.end();
  });

  it('should return the institute’s admin and no other member', async () => {
    expect(await repo.findInstituteAdmins(institute.tenantId)).toEqual([
      { userId: institute.userId, membershipId: institute.membershipId },
    ]);
  });

  it('should return only the other institute’s admin for the other institute', async () => {
    expect(await repo.findInstituteAdmins(otherInstitute.tenantId)).toEqual([
      { userId: otherInstitute.userId, membershipId: otherInstitute.membershipId },
    ]);
  });
});
