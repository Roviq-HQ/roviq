/**
 * ROV-352: the institute's "Allow exemptions" setting decides whether a section at its hard
 * maximum takes one more student, and the reason typed for it is kept with the placement.
 * Real PostgreSQL + RLS.
 */
import { randomUUID } from 'node:crypto';
import {
  AcademicStatus,
  AdmissionType,
  DEFAULT_SECTION_STRENGTH_NORMS,
  DefaultRoles,
  ErrorCode,
  Gender,
  SocialCategory,
} from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  instituteConfigs,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentProfiles,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { createMock } from '@roviq/testing';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { IdentityService } from '../../../auth/identity.service.ts';
import {
  createBulkStudentImportActivities,
  ROW_SECTION_FULL,
} from '../workflows/bulk-student-import.activities.ts';
import type { ImportFileStore } from '../workflows/bulk-student-import.types.ts';

const ORIGIN = 'test:section-exemptions';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const ENROLL = `mutation Enroll($input: EnrollStudentInput!) { enrollStudent(input: $input) }`;
const MOVE = `
  mutation Move($input: UpdateStudentSectionInput!) { updateStudentSection(input: $input) }`;
const CHANGE = `
  mutation Change($input: ChangeStudentClassInput!) { changeStudentClass(input: $input) }`;
const CREATE = `
  mutation Create($input: CreateStudentInput!) { createStudent(input: $input) { id } }`;

/** One institute: a year and two classes, each with a full section (hard maximum 1). */
interface Fixture {
  inst: TestInstitute;
  token: string;
  yearId: string;
  class1: string;
  class2: string;
  /** Class 1, hard maximum 1, one student in it. */
  full: string;
  /** Class 2, hard maximum 1, one student in it. */
  full2: string;
}

describe('Section exemptions (ROV-352, integration)', () => {
  let result: IntegrationAppResult;
  let off: Fixture;
  let on: Fixture;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  const send = (fixture: Fixture, query: string, input: Record<string, unknown>) =>
    gqlRequest<Record<string, unknown>>(result.httpServer, {
      query,
      variables: { input },
      token: fixture.token,
    });

  const codeOf = (res: { errors?: Array<{ extensions?: { code?: unknown } }> }) =>
    res.errors?.[0]?.extensions?.code;

  /** `null`: the institute has no configuration row, so the server's default norms apply. */
  async function setUp(exemptionAllowed: boolean | null): Promise<Fixture> {
    const inst = await createTestInstitute(result.db);
    const token = createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });
    const ids = await asAdmin(async (tx) => {
      const tenantId = inst.tenantId;
      if (exemptionAllowed !== null) {
        await tx.insert(instituteConfigs).values({
          tenantId,
          sectionStrengthNorms: { optimal: 1, hardMax: 1, exemptionAllowed },
          ...BY,
        });
      }
      await tx.insert(roles).values({
        name: { en: DefaultRoles.Student },
        scope: 'institute',
        tenantId,
        abilities: [],
        isDefault: false,
        isSystem: false,
        ...BY,
      });
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: true,
          status: 'ACTIVE',
          ...BY,
        })
        .returning({ id: academicYears.id });
      const addStandard = async (order: number) => {
        const [row] = await tx
          .insert(standards)
          .values({
            tenantId,
            academicYearId: year.id,
            name: { en: `Class ${order}` },
            numericOrder: order,
            level: 'PRIMARY',
            ...BY,
          })
          .returning({ id: standards.id });
        return row.id;
      };
      const addSection = async (standardId: string, name: string) => {
        const [row] = await tx
          .insert(sections)
          .values({
            tenantId,
            standardId,
            academicYearId: year.id,
            name: { en: name },
            displayLabel: name,
            capacity: 40,
            ...BY,
          })
          .returning({ id: sections.id });
        return row.id;
      };
      const class1 = await addStandard(1);
      const class2 = await addStandard(2);
      return {
        yearId: year.id,
        class1,
        class2,
        full: await addSection(class1, '1-A'),
        full2: await addSection(class2, '2-A'),
      };
    });
    const fixture = { inst, token, ...ids };
    await place(fixture, await addStudent(fixture), fixture.class1, fixture.full);
    await place(fixture, await addStudent(fixture), fixture.class2, fixture.full2);
    return fixture;
  }

  function addStudent(
    fixture: Fixture,
    academicStatus: AcademicStatus = AcademicStatus.ENROLLED,
  ): Promise<string> {
    const { tenantId } = fixture.inst;
    return asAdmin(async (tx) => {
      const suffix = randomUUID().slice(0, 8);
      const [user] = await tx
        .insert(users)
        .values({
          email: `exempt_${suffix}@test.local`,
          username: `exempt_${suffix}`,
          passwordHash: 'not-a-real-hash',
          ...BY,
        })
        .returning({ id: users.id });
      const name = { firstName: { en: `Student ${suffix}` }, lastName: { en: 'Sharma' } };
      await tx
        .insert(userProfiles)
        .values({ userId: user.id, gender: Gender.FEMALE, ...name, ...BY });
      await tx
        .insert(tenantUserProfiles)
        .values({ tenantId, userId: user.id, gender: Gender.FEMALE, ...name, ...BY });
      const [membership] = await tx
        .insert(memberships)
        .values({ tenantId, userId: user.id, roleId: fixture.inst.roleId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      const [profile] = await tx
        .insert(studentProfiles)
        .values({
          tenantId,
          userId: user.id,
          membershipId: membership.id,
          admissionNumber: `EX-${suffix}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      return profile.id;
    });
  }

  function place(
    fixture: Fixture,
    studentProfileId: string,
    standardId: string,
    sectionId: string,
  ) {
    return asAdmin(async (tx) => {
      const [row] = await tx
        .insert(studentAcademics)
        .values({
          tenantId: fixture.inst.tenantId,
          studentProfileId,
          academicYearId: fixture.yearId,
          standardId,
          sectionId,
          ...BY,
        })
        .returning({ id: studentAcademics.id });
      return row.id;
    });
  }

  /** A new empty section of class 1: the hard maximum (1) is per section, so each test gets one. */
  const emptySection = (fixture: Fixture) =>
    asAdmin(async (tx) => {
      const [row] = await tx
        .insert(sections)
        .values({
          tenantId: fixture.inst.tenantId,
          standardId: fixture.class1,
          academicYearId: fixture.yearId,
          name: { en: `1-${randomUUID().slice(0, 4)}` },
          displayLabel: '1-X',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      return row.id;
    });

  const strengthOf = (sectionId: string) =>
    asAdmin(async (tx) => {
      const [row] = await tx
        .select({ strength: sections.currentStrength })
        .from(sections)
        .where(eq(sections.id, sectionId));
      return row.strength;
    });

  /** Holds a section's row lock in a transaction of its own until `release()`. */
  async function holdRow(sectionId: string) {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let onLocked = (_pid: number) => {};
    const locked = new Promise<number>((resolve) => {
      onLocked = resolve;
    });
    const done = asAdmin(async (tx) => {
      // The lock the placements take themselves, so the hold changes nothing but the timing.
      await tx
        .select({ id: sections.id })
        .from(sections)
        .where(eq(sections.id, sectionId))
        .for('no key update');
      const pid = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      onLocked(pid.rows[0].pid);
      await released;
    });
    const pid = await locked;
    /** Resolves once `n` backends wait for this hold, and for nothing else in the database. */
    const waitedOnBy = async (n: number) => {
      for (let i = 0; i < 400; i++) {
        const waiting = await asAdmin((tx) =>
          tx.execute<{ n: number }>(
            // The first waiter waits on the hold; the next ones queue behind the first.
            sql`SELECT count(*)::int AS n FROM pg_stat_activity a
                WHERE ${pid} = ANY (pg_blocking_pids(a.pid))
                   OR EXISTS (SELECT 1 FROM pg_stat_activity w
                              WHERE ${pid} = ANY (pg_blocking_pids(w.pid))
                                AND w.pid = ANY (pg_blocking_pids(a.pid)))`,
          ),
        );
        if ((waiting.rows[0]?.n ?? 0) >= n) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`Fewer than ${n} requests ever waited on the held section`);
    };
    return { release, done, waitedOnBy };
  }

  /** Every live placement of the institute, with its stored reason. */
  const placements = (fixture: Fixture) =>
    asAdmin(async (tx) =>
      (
        await tx
          .select({
            id: studentAcademics.id,
            studentProfileId: studentAcademics.studentProfileId,
            sectionId: studentAcademics.sectionId,
            reason: studentAcademics.capacityOverrideReason,
          })
          .from(studentAcademics)
          .where(eq(studentAcademics.tenantId, fixture.inst.tenantId))
      ).sort((a, b) => a.id.localeCompare(b.id)),
    );

  const reasonOf = async (fixture: Fixture, studentProfileId: string) =>
    (await placements(fixture)).find((row) => row.studentProfileId === studentProfileId)?.reason;

  const studentCount = (fixture: Fixture) =>
    asAdmin(
      async (tx) =>
        (
          await tx
            .select({ id: studentProfiles.id })
            .from(studentProfiles)
            .where(eq(studentProfiles.tenantId, fixture.inst.tenantId))
        ).length,
    );

  const enrolInput = (fixture: Fixture, studentProfileId: string, sectionId: string) => ({
    studentProfileId,
    academicYearId: fixture.yearId,
    standardId: fixture.class1,
    sectionId,
  });

  const createInput = (fixture: Fixture, sectionId: string, overrideReason?: string) => ({
    firstName: { en: `New ${randomUUID().slice(0, 6)}` },
    gender: Gender.FEMALE,
    academicYearId: fixture.yearId,
    standardId: fixture.class1,
    sectionId,
    ...(overrideReason === undefined ? {} : { overrideReason }),
  });

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    off = await setUp(false);
    on = await setUp(true);
  });

  afterAll(async () => {
    await result?.close();
  });

  describe('when the institute allows no exemptions', () => {
    it('should refuse an enrolment into a full section even with a reason, and write nothing', async () => {
      const student = await addStudent(off);
      const before = await placements(off);

      const res = await send(off, ENROLL, {
        ...enrolInput(off, student, off.full),
        overrideReason: 'Sibling in this section',
      });

      expect(codeOf(res)).toBe(ErrorCode.SECTION_EXEMPTIONS_NOT_ALLOWED);
      expect(await placements(off)).toEqual(before);
    });

    it('should refuse a section change into a full section even with a reason', async () => {
      const student = await addStudent(off);
      const academicId = await place(off, student, off.class1, await emptySection(off));
      const before = await placements(off);

      const res = await send(off, MOVE, {
        studentAcademicId: academicId,
        newSectionId: off.full,
        overrideReason: 'Sibling in this section',
      });

      expect(codeOf(res)).toBe(ErrorCode.SECTION_EXEMPTIONS_NOT_ALLOWED);
      expect(await placements(off)).toEqual(before);
    });

    it('should refuse a class change into a full section even with a reason', async () => {
      const student = await addStudent(off);
      const academicId = await place(off, student, off.class1, await emptySection(off));
      const before = await placements(off);

      const res = await send(off, CHANGE, {
        studentAcademicId: academicId,
        standardId: off.class2,
        sectionId: off.full2,
        overrideReason: 'Sibling in this section',
      });

      expect(codeOf(res)).toBe(ErrorCode.SECTION_EXEMPTIONS_NOT_ALLOWED);
      expect(await placements(off)).toEqual(before);
    });

    it('should refuse a new student in a full section even with a reason, and keep no student', async () => {
      const before = await studentCount(off);

      const res = await send(off, CREATE, createInput(off, off.full, 'Sibling in this section'));

      expect(codeOf(res)).toBe(ErrorCode.SECTION_EXEMPTIONS_NOT_ALLOWED);
      expect(await studentCount(off)).toBe(before);
    });

    it('should place a student in a section with room and keep no reason', async () => {
      const student = await addStudent(off);

      const res = await send(off, ENROLL, {
        ...enrolInput(off, student, await emptySection(off)),
        overrideReason: 'Not needed here',
      });

      expect(res.errors).toBeUndefined();
      expect(await reasonOf(off, student)).toBeNull();
    });
  });

  describe('when the institute allows exemptions', () => {
    it('should refuse an enrolment into a full section without a reason or with a blank one', async () => {
      const student = await addStudent(on);
      const before = await placements(on);

      for (const overrideReason of [undefined, '   ']) {
        const res = await send(on, ENROLL, {
          ...enrolInput(on, student, on.full),
          ...(overrideReason === undefined ? {} : { overrideReason }),
        });
        expect(codeOf(res)).toBe(ErrorCode.SECTION_CAPACITY_EXCEEDED);
      }
      expect(await placements(on)).toEqual(before);
    });

    it('should enrol into a full section with a reason and keep the reason, trimmed', async () => {
      const student = await addStudent(on);

      const res = await send(on, ENROLL, {
        ...enrolInput(on, student, on.full),
        overrideReason: '  Sibling in this section  ',
      });

      expect(res.errors).toBeUndefined();
      expect(await reasonOf(on, student)).toBe('Sibling in this section');
    });

    it('should keep the reason of a section change into a full section and drop it on leaving', async () => {
      const student = await addStudent(on);
      const room = await emptySection(on);
      const academicId = await place(on, student, on.class1, room);

      const moved = await send(on, MOVE, {
        studentAcademicId: academicId,
        newSectionId: on.full,
        overrideReason: 'Parent asked for it',
      });
      expect(moved.errors).toBeUndefined();
      expect(await reasonOf(on, student)).toBe('Parent asked for it');

      const back = await send(on, MOVE, { studentAcademicId: academicId, newSectionId: room });
      expect(back.errors).toBeUndefined();
      expect(await reasonOf(on, student)).toBeNull();
    });

    it('should keep the reason of a class change into a full section', async () => {
      const student = await addStudent(on);
      const academicId = await place(on, student, on.class1, await emptySection(on));

      const res = await send(on, CHANGE, {
        studentAcademicId: academicId,
        standardId: on.class2,
        sectionId: on.full2,
        overrideReason: 'Repeats class 2',
      });

      expect(res.errors).toBeUndefined();
      expect(await reasonOf(on, student)).toBe('Repeats class 2');
    });

    it('should create a student in a full section only with a reason, and keep it', async () => {
      const before = await studentCount(on);
      const refused = await send(on, CREATE, createInput(on, on.full));
      expect(codeOf(refused)).toBe(ErrorCode.SECTION_CAPACITY_EXCEEDED);
      expect(await studentCount(on)).toBe(before);

      const res = await send(on, CREATE, createInput(on, on.full, 'RTE seat'));

      expect(res.errors).toBeUndefined();
      const created = res.data?.createStudent as { id: string } | undefined;
      if (!created) throw new Error('createStudent returned nothing');
      expect(await reasonOf(on, created.id)).toBe('RTE seat');
    });

    it.each([
      ['501 characters', 'x'.repeat(501)],
      // `@MaxLength` does not count U+FE0F; PostgreSQL's length() does: 600 code points.
      ['600 code points with variation selectors', 'x\uFE0F'.repeat(300)],
    ])('should refuse a reason of %s with VALIDATION_FAILED', async (_, overrideReason) => {
      const student = await addStudent(on);
      const before = await placements(on);

      const res = await send(on, ENROLL, { ...enrolInput(on, student, on.full), overrideReason });

      expect(codeOf(res)).toBe(ErrorCode.VALIDATION_FAILED);
      expect(await placements(on)).toEqual(before);
    });
  });

  describe('when the institute has no section norms', () => {
    it('should take a reasoned placement into a section at the default hard maximum', async () => {
      const fixture = await setUp(null);
      // One student is already in it: fill it up to the default hard maximum.
      for (let i = 1; i < DEFAULT_SECTION_STRENGTH_NORMS.hardMax; i++) {
        await place(fixture, await addStudent(fixture), fixture.class1, fixture.full);
      }
      const student = await addStudent(fixture);

      const refused = await send(fixture, ENROLL, enrolInput(fixture, student, fixture.full));
      expect(codeOf(refused)).toBe(ErrorCode.SECTION_CAPACITY_EXCEEDED);

      const res = await send(fixture, ENROLL, {
        ...enrolInput(fixture, student, fixture.full),
        overrideReason: 'Sibling in this section',
      });
      expect(res.errors).toBeUndefined();
      expect(await reasonOf(fixture, student)).toBe('Sibling in this section');
    });
  });

  describe('concurrent placements', () => {
    it('should place exactly one of two enrolments racing for the last seat', async () => {
      const sectionId = await emptySection(on);
      const [a, b] = [await addStudent(on), await addStudent(on)];
      // Both requests reach the section while it is held, so both read it before either writes.
      // The hold, both requests and the poll need a connection each at the same moment: open
      // them now, so the race does not wait on (or fail for) a new connection under load.
      await Promise.all(
        Array.from({ length: 5 }, () => asAdmin((tx) => tx.execute(sql`SELECT pg_sleep(0.05)`))),
      );
      const held = await holdRow(sectionId);
      const racing = Promise.all([
        send(on, ENROLL, enrolInput(on, a, sectionId)),
        send(on, ENROLL, enrolInput(on, b, sectionId)),
      ]);
      try {
        await held.waitedOnBy(2);
      } finally {
        held.release();
        await held.done;
      }
      const responses = await racing;

      expect(responses.map(codeOf).sort()).toEqual([
        ErrorCode.SECTION_CAPACITY_EXCEEDED,
        undefined,
      ]);
      expect(await strengthOf(sectionId)).toBe(1);
    });
  });

  describe('a student counted again in their own section', () => {
    it('should let a suspended student return to a full section with no reason, exemptions off', async () => {
      const student = await addStudent(off, AcademicStatus.SUSPENDED);
      await place(off, student, off.class1, off.full);
      const before = await strengthOf(off.full);

      const res = await gqlRequest<{ transitionStudentStatus: { academicStatus: string } }>(
        result.httpServer,
        {
          query: `mutation Back($id: ID!) {
            transitionStudentStatus(id: $id, newStatus: ENROLLED) { academicStatus }
          }`,
          variables: { id: student },
          token: off.token,
        },
      );

      expect(res.errors).toBeUndefined();
      expect(res.data?.transitionStudentStatus.academicStatus).toBe(AcademicStatus.ENROLLED);
      // The seat was already theirs: the section goes past its hard maximum and no reason is kept.
      expect(await strengthOf(off.full)).toBe(before + 1);
      expect(await reasonOf(off, student)).toBeNull();
    });
  });

  describe('bulk import', () => {
    const importInto = (fixture: Fixture, sectionId: string) =>
      createBulkStudentImportActivities(
        result.db,
        null,
        result.app.get(IdentityService),
        createMock<ImportFileStore>(),
      ).insertBatch(
        fixture.inst.tenantId,
        fixture.yearId,
        fixture.class1,
        sectionId,
        fixture.inst.userId,
        [
          {
            rowNumber: 1,
            firstName: 'Imported',
            dateOfBirth: '2018-06-01',
            gender: Gender.FEMALE,
            standardId: fixture.class1,
            sectionId,
          },
        ],
      );

    it.each([
      ['allows no exemptions', () => off],
      ['allows exemptions', () => on],
    ])('should refuse a row into a full section when the institute %s', async (_, fixture) => {
      const before = await studentCount(fixture());

      const outcome = await importInto(fixture(), fixture().full);

      expect(outcome).toEqual({
        created: 0,
        skipped: 0,
        errors: [{ rowNumber: 1, field: 'section_id', reason: ROW_SECTION_FULL }],
      });
      expect(await studentCount(fixture())).toBe(before);
    });
  });

  describe("another institute's section", () => {
    const request = foreignIdRequests({
      httpServer: () => result.httpServer,
      foreignIds: () => ({ full: off.full, class1: off.class1 }),
      callerTokens: () => [on.token],
      specFile: import.meta.filename,
      notCompared: {},
    });

    it('should answer a full section of an institute with no exemptions as a section that does not exist', async () => {
      const student = await addStudent(on);
      const beforeOn = await placements(on);
      const beforeOff = await placements(off);

      const res = await request({
        query: ENROLL,
        token: on.token,
        variables: {
          input: { ...enrolInput(on, student, off.full), overrideReason: 'Sibling' },
        },
      });

      expect(codeOf(res)).toBe(ErrorCode.SECTION_NOT_FOUND);
      expect(await placements(on)).toEqual(beforeOn);
      expect(await placements(off)).toEqual(beforeOff);
    });

    it('should answer a section change into it as a section that does not exist', async () => {
      const student = await addStudent(on);
      const academicId = await place(on, student, on.class1, await emptySection(on));
      const beforeOff = await placements(off);

      const res = await request({
        query: MOVE,
        token: on.token,
        variables: {
          input: { studentAcademicId: academicId, newSectionId: off.full, overrideReason: 'x' },
        },
      });

      expect(codeOf(res)).toBe(ErrorCode.SECTION_NOT_FOUND);
      expect(await reasonOf(on, student)).toBeNull();
      expect(await placements(off)).toEqual(beforeOff);
    });
  });

  describe('database rule', () => {
    it('should refuse a blank or over-long reason for the institute role', async () => {
      const student = await addStudent(on);
      const academicId = await place(on, student, on.class1, await emptySection(on));

      for (const reason of ['   ', 'x'.repeat(501)]) {
        await expect(
          withTenant(result.db, mkInstituteCtx(on.inst.tenantId, ORIGIN), (tx) =>
            tx
              .update(studentAcademics)
              .set({ capacityOverrideReason: reason })
              .where(eq(studentAcademics.id, academicId)),
          ),
        ).rejects.toMatchObject({
          cause: { code: '23514', constraint: 'student_academics_capacity_override_reason_valid' },
        });
      }
      expect(await reasonOf(on, student)).toBeNull();
    });
  });
});
