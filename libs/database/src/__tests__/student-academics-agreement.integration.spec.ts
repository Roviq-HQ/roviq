/**
 * A student's year record names a class of its own year and a section of its own class
 * (ROV-326). PostgreSQL holds the rule, so it is attempted here as `roviq_app` with no service
 * in between.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, expectRefused } from './role-helpers.ts';
import { createMembership, createTestUser, findRole, TEST_SUPERUSER_URL } from './test-helpers.ts';

const INSTITUTE = '00000000-0000-7000-a000-000000000101';

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_SUPERUSER_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
});

interface Fixture {
  userId: string;
  profileId: string;
  year: string;
  otherYear: string;
  /** A class of `year` and a section of it. */
  standard: string;
  section: string;
  /** Another class of `year` and a section of it. */
  siblingStandard: string;
  siblingSection: string;
  /** A class of `otherYear` and a section of it. */
  otherYearStandard: string;
  otherYearSection: string;
}

/** Two years, three classes and a student, all of one institute, in the caller's transaction. */
async function build(client: pg.PoolClient): Promise<Fixture> {
  const userId = await createTestUser(client, randomUUID());
  const membershipId = randomUUID();
  await createMembership(
    client,
    membershipId,
    userId,
    INSTITUTE,
    await findRole(client, INSTITUTE),
  );
  const profileId = randomUUID();
  await client.query(
    `INSERT INTO student_profiles (id, user_id, membership_id, tenant_id, admission_number,
       admission_date, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, '2031-04-01', $2, $2)`,
    [profileId, userId, membershipId, INSTITUTE, `AGR-${profileId.slice(0, 8)}`],
  );

  const addYear = async (label: string, start: string, end: string) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO academic_years (tenant_id, label, start_date, end_date, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
      [INSTITUTE, label, start, end, userId],
    );
    return rows[0].id;
  };
  const addStandard = async (yearId: string, order: number) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO standards (tenant_id, academic_year_id, name, numeric_order, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
      [INSTITUTE, yearId, JSON.stringify({ en: `Agreement ${order}` }), order, userId],
    );
    return rows[0].id;
  };
  const addSection = async (standardId: string, yearId: string) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO sections (tenant_id, standard_id, academic_year_id, name, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`,
      [INSTITUTE, standardId, yearId, JSON.stringify({ en: 'A' }), userId],
    );
    return rows[0].id;
  };

  const year = await addYear('2031-32', '2031-04-01', '2032-03-31');
  const otherYear = await addYear('2032-33', '2032-04-01', '2033-03-31');
  const standard = await addStandard(year, 1);
  const siblingStandard = await addStandard(year, 2);
  const otherYearStandard = await addStandard(otherYear, 1);
  return {
    userId,
    profileId,
    year,
    otherYear,
    standard,
    section: await addSection(standard, year),
    siblingStandard,
    siblingSection: await addSection(siblingStandard, year),
    otherYearStandard,
    otherYearSection: await addSection(otherYearStandard, otherYear),
  };
}

const INSERT = `
  INSERT INTO student_academics (student_profile_id, academic_year_id, standard_id, section_id,
    tenant_id, created_by, updated_by)
  VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`;

async function inInstitute(fn: (client: pg.PoolClient, fixture: Fixture) => Promise<void>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fixture = await build(client);
    await asInstitute(client, INSTITUTE);
    await fn(client, fixture);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

describe('student_academics: the class belongs to the year, the section to the class', () => {
  it('accepts a class of the year with one of its sections', async () => {
    await inInstitute(async (client, f) => {
      const { rows } = await client.query(INSERT, [
        f.profileId,
        f.year,
        f.standard,
        f.section,
        INSTITUTE,
        f.userId,
      ]);
      expect(rows).toHaveLength(1);
    });
  });

  it('refuses an insert whose class belongs to another year', async () => {
    await inInstitute(async (client, f) => {
      await expectRefused(client, /student_academics_standard_id_year_fkey/, INSERT, [
        f.profileId,
        f.year,
        f.otherYearStandard,
        f.otherYearSection,
        INSTITUTE,
        f.userId,
      ]);
    });
  });

  it('refuses an insert whose section belongs to another class', async () => {
    await inInstitute(async (client, f) => {
      await expectRefused(client, /student_academics_section_id_standard_fkey/, INSERT, [
        f.profileId,
        f.year,
        f.standard,
        f.siblingSection,
        INSTITUTE,
        f.userId,
      ]);
    });
  });

  it('refuses an update that moves the row to a section of another class, or a class of another year', async () => {
    await inInstitute(async (client, f) => {
      const { rows } = await client.query<{ id: string }>(INSERT, [
        f.profileId,
        f.year,
        f.standard,
        f.section,
        INSTITUTE,
        f.userId,
      ]);
      const id = rows[0].id;

      await expectRefused(
        client,
        /student_academics_section_id_standard_fkey/,
        'UPDATE student_academics SET section_id = $2 WHERE id = $1',
        [id, f.siblingSection],
      );
      // A class change that forgets the section.
      await expectRefused(
        client,
        /student_academics_section_id_standard_fkey/,
        'UPDATE student_academics SET standard_id = $2 WHERE id = $1',
        [id, f.siblingStandard],
      );
      await expectRefused(
        client,
        /student_academics_standard_id_year_fkey/,
        'UPDATE student_academics SET standard_id = $2, section_id = $3 WHERE id = $1',
        [id, f.otherYearStandard, f.otherYearSection],
      );

      // The class and its section together are accepted.
      const moved = await client.query(
        'UPDATE student_academics SET standard_id = $2, section_id = $3 WHERE id = $1',
        [id, f.siblingStandard, f.siblingSection],
      );
      expect(moved.rowCount).toBe(1);
    });
  });
});
