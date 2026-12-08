/**
 * The academic fields of the transfer certificate snapshot (ROV-213) against real PostgreSQL:
 * subjects, last published examination and attendance, read as the institute.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import type { AttendanceStatus, ExamStatus, ExamType } from '@roviq/common-types';
import {
  academicYears,
  attendanceEntries,
  attendanceSessions,
  createDrizzleDb,
  type DrizzleDB,
  examMarks,
  examSchedules,
  exams,
  gradeBands,
  gradingSchemes,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sectionSubjects,
  sections,
  standardSubjects,
  standards,
  studentAcademics,
  studentProfiles,
  subjects,
  tcRegister,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import { createTestInstitute, type TestInstitute } from '@roviq/testing/integration';
import { and, eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTCIssuanceActivities } from '../workflows/tc-issuance.activities.ts';

const hasTestDb = !!process.env.DATABASE_URL_TEST;
const ORIGIN = 'test:tc-snapshot';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const NEUTRAL = 'As per institute records';

interface Fixture {
  tenantId: string;
  yearId: string;
  previousYearId: string;
  standardId: string;
  sectionId: string;
  otherSectionId: string;
  userId: string;
  membershipId: string;
  studentProfileId: string;
  actorMembershipId: string;
}

describe.skipIf(!hasTestDb)('TC snapshot: subjects, last examination, attendance', () => {
  let pool: Pool;
  let db: DrizzleDB;

  const admin = <T>(fn: (tx: DrizzleDB) => Promise<T>) => withAdmin(db, mkAdminCtx(ORIGIN), fn);

  async function only<T>(rows: Promise<T[]>): Promise<T> {
    const [row] = await rows;
    assert(row);
    return row;
  }

  /** A student of Class 9-A of a fresh institute; `userId` takes a person who already exists. */
  async function fixture(userId?: string): Promise<Fixture> {
    const inst: TestInstitute = await createTestInstitute(db);
    const { tenantId } = inst;
    return admin(async (tx) => {
      const suffix = randomUUID().slice(0, 8);
      const role = await only(
        tx
          .insert(roles)
          .values({
            name: { en: 'People' },
            scope: 'institute',
            tenantId,
            abilities: [],
            isDefault: false,
            isSystem: false,
            ...BY,
          })
          .returning({ id: roles.id }),
      );
      const year = (label: string, startDate: string, endDate: string) =>
        only(
          tx
            .insert(academicYears)
            .values({ tenantId, label, startDate, endDate, ...BY })
            .returning({ id: academicYears.id }),
        );
      const previousYear = await year('2024-25', '2024-04-01', '2025-03-31');
      const current = await year('2025-26', '2025-04-01', '2026-03-31');
      const standard = await only(
        tx
          .insert(standards)
          .values({
            tenantId,
            academicYearId: current.id,
            name: { en: 'Class 9' },
            numericOrder: 9,
            udiseClassCode: 9,
            ...BY,
          })
          .returning({ id: standards.id }),
      );
      const section = (letter: string) =>
        only(
          tx
            .insert(sections)
            .values({
              tenantId,
              standardId: standard.id,
              academicYearId: current.id,
              name: { en: letter },
              ...BY,
            })
            .returning({ id: sections.id }),
        );
      const a = await section('A');
      const b = await section('B');
      let personId = userId;
      if (!personId) {
        const user = await only(
          tx
            .insert(users)
            .values({
              email: `snap_${suffix}@test.local`,
              username: `snap_${suffix}`,
              passwordHash: 'x',
              ...BY,
            })
            .returning({ id: users.id }),
        );
        personId = user.id;
        await tx
          .insert(userProfiles)
          .values({ userId: personId, firstName: { en: 'Mira' }, ...BY });
      }
      await tx
        .insert(tenantUserProfiles)
        .values({ tenantId, userId: personId, firstName: { en: 'Mira' }, ...BY });
      const membership = await only(
        tx
          .insert(memberships)
          .values({ userId: personId, roleId: role.id, tenantId, abilities: [], ...BY })
          .returning({ id: memberships.id }),
      );
      const profile = await only(
        tx
          .insert(studentProfiles)
          .values({
            tenantId,
            userId: personId,
            membershipId: membership.id,
            admissionNumber: `SNAP-${suffix}`,
            admissionDate: '2025-04-01',
            ...BY,
          })
          .returning({ id: studentProfiles.id }),
      );
      await tx.insert(studentAcademics).values({
        tenantId,
        studentProfileId: profile.id,
        academicYearId: current.id,
        standardId: standard.id,
        sectionId: a.id,
        ...BY,
      });
      return {
        tenantId,
        yearId: current.id,
        previousYearId: previousYear.id,
        standardId: standard.id,
        sectionId: a.id,
        otherSectionId: b.id,
        userId: personId,
        membershipId: membership.id,
        studentProfileId: profile.id,
        actorMembershipId: inst.membershipId,
      };
    });
  }

  async function snapshot(f: Fixture) {
    const tc = await admin((tx) =>
      only(
        tx
          .insert(tcRegister)
          .values({
            tenantId: f.tenantId,
            studentProfileId: f.studentProfileId,
            academicYearId: f.yearId,
            tcSerialNumber: `TC-REQ-${randomUUID()}`,
            status: 'CLEARANCE_COMPLETE',
            reason: 'Transfer',
            requestedBy: SYSTEM_USER_ID,
            ...BY,
          })
          .returning({ id: tcRegister.id }),
      ),
    );
    const populated = await createTCIssuanceActivities(db).populateTcData(
      f.tenantId,
      tc.id,
      f.studentProfileId,
    );
    assert(populated);
    const stored = await admin((tx) =>
      only(
        tx.select({ tcData: tcRegister.tcData }).from(tcRegister).where(eq(tcRegister.id, tc.id)),
      ),
    );
    expect(stored.tcData).toEqual(populated.tcData);
    return populated.tcData;
  }

  async function addSubject(
    f: Fixture,
    name: string,
    options: { sectionIds?: string[]; isElective?: boolean; electiveGroup?: string } = {},
  ): Promise<string> {
    const { sectionIds, ...columns } = options;
    return admin(async (tx) => {
      const subject = await only(
        tx
          .insert(subjects)
          .values({ tenantId: f.tenantId, name, ...columns, ...BY })
          .returning({ id: subjects.id }),
      );
      const link = { tenantId: f.tenantId, subjectId: subject.id, ...BY };
      await tx.insert(standardSubjects).values({ ...link, standardId: f.standardId });
      for (const sectionId of sectionIds ?? []) {
        await tx.insert(sectionSubjects).values({ ...link, sectionId });
      }
      return subject.id;
    });
  }

  async function addScheme(f: Fixture) {
    await admin(async (tx) => {
      const scheme = await only(
        tx
          .insert(gradingSchemes)
          .values({ tenantId: f.tenantId, name: { en: 'Default' }, isDefault: true, ...BY })
          .returning({ id: gradingSchemes.id }),
      );
      const base = { tenantId: f.tenantId, gradingSchemeId: scheme.id, ...BY };
      await tx.insert(gradeBands).values([
        { ...base, grade: 'P', minPercent: 33, maxPercent: 100, isPassing: true },
        { ...base, grade: 'F', minPercent: 0, maxPercent: 32.99, isPassing: false },
      ]);
    });
  }

  async function addExam(
    f: Fixture,
    exam: {
      name: string;
      marks: ReadonlyArray<[subjectId: string, obtained: number | null]>;
      type?: ExamType;
      status?: ExamStatus;
      endDate?: string;
      yearId?: string;
    },
  ) {
    await admin(async (tx) => {
      const row = await only(
        tx
          .insert(exams)
          .values({
            tenantId: f.tenantId,
            academicYearId: exam.yearId ?? f.yearId,
            name: { en: exam.name },
            type: exam.type ?? 'ANNUAL',
            status: exam.status ?? 'RESULTS_PUBLISHED',
            endDate: exam.endDate ?? '2025-09-30',
            ...BY,
          })
          .returning({ id: exams.id }),
      );
      for (const [subjectId, obtainedMarks] of exam.marks) {
        const schedule = await only(
          tx
            .insert(examSchedules)
            .values({
              tenantId: f.tenantId,
              examId: row.id,
              sectionId: f.sectionId,
              subjectId,
              maxMarks: 100,
              ...BY,
            })
            .returning({ id: examSchedules.id }),
        );
        if (obtainedMarks === null) continue;
        await tx.insert(examMarks).values({
          tenantId: f.tenantId,
          examScheduleId: schedule.id,
          studentId: f.membershipId,
          obtainedMarks,
          ...BY,
        });
      }
    });
  }

  async function mark(
    f: Fixture,
    date: string,
    status: AttendanceStatus,
    options: { period?: number; yearId?: string } = {},
  ): Promise<string> {
    return admin(async (tx) => {
      const session = await only(
        tx
          .insert(attendanceSessions)
          .values({
            tenantId: f.tenantId,
            sectionId: f.sectionId,
            academicYearId: options.yearId ?? f.yearId,
            date,
            period: options.period ?? null,
            lecturerId: f.actorMembershipId,
            ...BY,
          })
          .returning({ id: attendanceSessions.id }),
      );
      await tx.insert(attendanceEntries).values({
        tenantId: f.tenantId,
        sessionId: session.id,
        studentId: f.membershipId,
        status,
        ...BY,
      });
      return session.id;
    });
  }

  beforeAll(() => {
    assert(process.env.DATABASE_URL_TEST);
    pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 5 });
    db = createDrizzleDb(pool);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('an institute with none of the data prints the neutral wording', async () => {
    expect(await snapshot(await fixture())).toMatchObject({
      subjectsStudied: NEUTRAL,
      lastExamResult: NEUTRAL,
      totalWorkingDays: NEUTRAL,
      totalPresentDays: NEUTRAL,
    });
  });

  it('subjects: those of the class and of the student’s section, by name', async () => {
    const f = await fixture();
    await addSubject(f, 'Science');
    await addSubject(f, 'French', { sectionIds: [f.sectionId] });
    await addSubject(f, 'German', { sectionIds: [f.otherSectionId] });
    await addSubject(f, 'Maths Basic', {
      isElective: true,
      electiveGroup: 'level',
      sectionIds: [f.sectionId],
    });
    const removed = await addSubject(f, 'Removed');
    await admin((tx) =>
      tx
        .update(subjects)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(subjects.id, removed)),
    );

    expect((await snapshot(f)).subjectsStudied).toBe('French, Maths Basic, Science');
  });

  it('subjects: neutral while an elective of the class is undecided for the student', async () => {
    const f = await fixture();
    await addSubject(f, 'Science');
    await addSubject(f, 'Music', { isElective: true, electiveGroup: 'arts' });

    expect((await snapshot(f)).subjectsStudied).toBe(NEUTRAL);
  });

  it('last examination: the latest published year-end one, with its result', async () => {
    const f = await fixture();
    await addScheme(f);
    const science = await addSubject(f, 'Science');
    const maths = await addSubject(f, 'Maths');
    await addExam(f, {
      name: 'Annual Exam',
      yearId: f.previousYearId,
      endDate: '2025-03-10',
      marks: [
        [science, 70],
        [maths, 55],
      ],
    });
    // Later, published and failed, but no year-end examination: the form does not ask for them.
    await addExam(f, { name: 'Half Yearly', type: 'HALF_YEARLY', marks: [[science, 5]] });
    await addExam(f, {
      name: 'Unit Test',
      type: 'UNIT_TEST',
      endDate: '2025-11-30',
      marks: [[science, 5]],
    });

    expect((await snapshot(f)).lastExamResult).toMatch(/^Annual Exam \(.+\): Passed$/);
  });

  it.each(['FINAL_TERM', 'BOARD'] as const)(
    'last examination: a %s examination is named',
    async (type) => {
      const f = await fixture();
      await addScheme(f);
      const science = await addSubject(f, 'Science');
      await addExam(f, { name: 'Year End', type, marks: [[science, 70]] });

      expect((await snapshot(f)).lastExamResult).toBe('Year End (2025-26): Passed');
    },
  );

  it.each(['MID_TERM', 'HALF_YEARLY'] as const)(
    'last examination: neutral when only a %s examination exists',
    async (type) => {
      const f = await fixture();
      await addScheme(f);
      const science = await addSubject(f, 'Science');
      await addExam(f, { name: 'Mid Year', type, marks: [[science, 70]] });

      expect((await snapshot(f)).lastExamResult).toBe(NEUTRAL);
    },
  );

  it.each(['MARKS_ENTRY', 'LOCKED', 'ARCHIVED'] as const)(
    'last examination: results in %s are never used',
    async (status) => {
      const f = await fixture();
      await addScheme(f);
      const science = await addSubject(f, 'Science');
      await addExam(f, { name: 'First Annual', marks: [[science, 70]] });
      await addExam(f, {
        name: 'Annual Exam',
        type: 'ANNUAL',
        status,
        endDate: '2026-03-10',
        marks: [[science, 10]],
      });

      expect((await snapshot(f)).lastExamResult).toBe('First Annual (2025-26): Passed');
    },
  );

  it('last examination: neutral when only unpublished results exist', async () => {
    const f = await fixture();
    await addScheme(f);
    const science = await addSubject(f, 'Science');
    await addExam(f, { name: 'First Annual', status: 'LOCKED', marks: [[science, 70]] });

    expect((await snapshot(f)).lastExamResult).toBe(NEUTRAL);
  });

  it('last examination: neutral when a paper has no mark or no grade band decides', async () => {
    const missing = await fixture();
    await addScheme(missing);
    await addExam(missing, {
      name: 'First Annual',
      marks: [
        [await addSubject(missing, 'Science'), 70],
        [await addSubject(missing, 'Maths'), null],
      ],
    });
    expect((await snapshot(missing)).lastExamResult).toBe(NEUTRAL);

    const noScheme = await fixture();
    await addExam(noScheme, {
      name: 'First Annual',
      marks: [[await addSubject(noScheme, 'Science'), 70]],
    });
    expect((await snapshot(noScheme)).lastExamResult).toBe(NEUTRAL);
  });

  it('attendance: days of the year, a late day as present, a leave day as not present', async () => {
    const f = await fixture();
    await mark(f, '2025-04-07', 'PRESENT');
    await mark(f, '2025-04-08', 'LATE');
    await mark(f, '2025-04-09', 'ABSENT');
    await mark(f, '2025-04-10', 'LEAVE');
    await mark(f, '2025-03-10', 'PRESENT', { yearId: f.previousYearId });

    expect(await snapshot(f)).toMatchObject({ totalWorkingDays: '4', totalPresentDays: '2' });
  });

  it('attendance: several periods are one day, and a whole-day session decides its day', async () => {
    const f = await fixture();
    await mark(f, '2025-04-07', 'ABSENT', { period: 1 });
    await mark(f, '2025-04-07', 'PRESENT', { period: 2 });
    await mark(f, '2025-04-08', 'ABSENT');
    await mark(f, '2025-04-08', 'PRESENT', { period: 1 });
    const removed = await mark(f, '2025-04-09', 'PRESENT');
    await admin((tx) =>
      tx
        .update(attendanceSessions)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(attendanceSessions.id, removed)),
    );

    expect(await snapshot(f)).toMatchObject({ totalWorkingDays: '2', totalPresentDays: '1' });
  });

  it('attendance: a student with days but none present prints 0', async () => {
    const f = await fixture();
    await mark(f, '2025-04-07', 'ABSENT');

    expect(await snapshot(f)).toMatchObject({ totalWorkingDays: '1', totalPresentDays: '0' });
  });

  it('reads nothing another institute holds of the same person', async () => {
    const other = await fixture();
    await addScheme(other);
    const science = await addSubject(other, 'Science');
    await addExam(other, { name: 'First Annual', marks: [[science, 70]] });
    await mark(other, '2025-04-07', 'PRESENT');

    const mine = await fixture(other.userId);
    expect(await snapshot(mine)).toMatchObject({
      subjectsStudied: NEUTRAL,
      lastExamResult: NEUTRAL,
      totalWorkingDays: NEUTRAL,
      totalPresentDays: NEUTRAL,
    });
  });

  it('refuses another institute’s student and leaves the TC as it was', async () => {
    const mine = await fixture();
    const other = await fixture();
    const tc = await admin((tx) =>
      only(
        tx
          .insert(tcRegister)
          .values({
            tenantId: mine.tenantId,
            studentProfileId: mine.studentProfileId,
            academicYearId: mine.yearId,
            tcSerialNumber: `TC-REQ-${randomUUID()}`,
            status: 'CLEARANCE_COMPLETE',
            reason: 'Transfer',
            requestedBy: SYSTEM_USER_ID,
            ...BY,
          })
          .returning({ id: tcRegister.id }),
      ),
    );
    await expect(
      createTCIssuanceActivities(db).populateTcData(mine.tenantId, tc.id, other.studentProfileId),
    ).rejects.toThrow('Student profile not found');
    const untouched = await admin((tx) =>
      tx
        .select({ id: tcRegister.id })
        .from(tcRegister)
        .where(and(eq(tcRegister.id, tc.id), eq(tcRegister.status, 'CLEARANCE_COMPLETE'))),
    );
    expect(untouched).toHaveLength(1);
  });
});
