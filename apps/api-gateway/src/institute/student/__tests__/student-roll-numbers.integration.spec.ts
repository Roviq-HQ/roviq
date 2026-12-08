/**
 * ROV-406 — giving a section's students roll numbers, changing one, and what a section or class
 * change does to the number. Real PostgreSQL + RLS.
 */
import { randomUUID } from 'node:crypto';
import { AuditEmitter } from '@roviq/audit';
import {
  type AbilityRule,
  AcademicStatus,
  type AcademicYearStatus,
  AdmissionType,
  ErrorCode,
  Gender,
  SocialCategory,
} from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  ROLL_NUMBER_UNIQUE_INDEX,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentProfiles,
  tenantSequences,
  tenantUserProfiles,
  uniqueViolationConstraint,
  userProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { requestContext } from '@roviq/request-context';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { ExaminationRepository } from '../../examination/repositories/examination.repository.ts';
import { nextRollNumber } from '../repositories/roll-number.ts';
import { lockSectionForPlacement } from '../repositories/section-strength.ts';

const ORIGIN = 'test:student-roll-numbers';

const RENUMBER = /* GraphQL */ `
  mutation RenumberSectionRollNumbers($input: RenumberSectionRollNumbersInput!) {
    renumberSectionRollNumbers(input: $input)
  }
`;
const UPDATE_ROLL = /* GraphQL */ `
  mutation UpdateStudentRollNumber($input: UpdateStudentRollNumberInput!) {
    updateStudentRollNumber(input: $input) {
      id
      rollNumber
      version
    }
  }
`;
const LIST_STUDENTS = /* GraphQL */ `
  query ListStudents($filter: StudentFilterInput) {
    listStudents(filter: $filter) {
      edges {
        node {
          id
          admissionNumber
          rollNumber
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;
const CHANGE_SECTION = /* GraphQL */ `
  mutation UpdateStudentSection($input: UpdateStudentSectionInput!) {
    updateStudentSection(input: $input)
  }
`;
const CHANGE_CLASS = /* GraphQL */ `
  mutation ChangeStudentClass($input: ChangeStudentClassInput!) {
    changeStudentClass(input: $input)
  }
`;

const audit = (tenantId: string) => ({
  tenantId,
  createdBy: SYSTEM_USER_ID,
  updatedBy: SYSTEM_USER_ID,
});

interface StudentSpec {
  firstName: string;
  lastName: string;
  gender: Gender;
  admissionNumber: string;
  academicStatus?: AcademicStatus;
}

interface Student {
  profileId: string;
  name: string;
}

function addYear(db: DrizzleDB, tenantId: string, label: string, status: AcademicYearStatus) {
  const start = Number(label.slice(0, 4));
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [row] = await tx
      .insert(academicYears)
      .values({
        ...audit(tenantId),
        label,
        startDate: `${start}-04-01`,
        endDate: `${start + 1}-03-31`,
        isActive: status === 'ACTIVE',
        status,
      })
      .returning({ id: academicYears.id });
    return row.id;
  });
}

function addStandard(db: DrizzleDB, tenantId: string, academicYearId: string, order: number) {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [row] = await tx
      .insert(standards)
      .values({
        ...audit(tenantId),
        academicYearId,
        name: { en: `Class ${order}` },
        numericOrder: order,
        level: 'PRIMARY' as const,
      })
      .returning({ id: standards.id });
    return row.id;
  });
}

function addSection(
  db: DrizzleDB,
  tenantId: string,
  place: { academicYearId: string; standardId: string },
  name: string,
  classTeacherId: string | null = null,
) {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [row] = await tx
      .insert(sections)
      .values({
        ...audit(tenantId),
        ...place,
        name: { en: name },
        displayLabel: name,
        displayOrder: 1,
        capacity: 40,
        classTeacherId,
      })
      .returning({ id: sections.id });
    return row.id;
  });
}

function addStudent(db: DrizzleDB, tenantId: string, spec: StudentSpec): Promise<Student> {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const suffix = randomUUID().slice(0, 8);
    const [role] = await tx
      .insert(roles)
      .values({
        name: { en: `Student ${suffix}` },
        scope: 'institute',
        tenantId,
        abilities: [],
        isDefault: false,
        isSystem: false,
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      })
      .returning({ id: roles.id });
    const [user] = await tx
      .insert(users)
      .values({
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        email: `roll_${suffix}@test.local`,
        username: `roll_${suffix}`,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    const name = { firstName: { en: spec.firstName }, lastName: { en: spec.lastName } };
    await tx.insert(userProfiles).values({
      userId: user.id,
      ...name,
      gender: spec.gender,
      createdBy: SYSTEM_USER_ID,
      updatedBy: SYSTEM_USER_ID,
    });
    // The institute's own copy: the renumber orders by this one.
    await tx.insert(tenantUserProfiles).values({
      ...audit(tenantId),
      userId: user.id,
      ...name,
      gender: spec.gender,
    });
    const [membership] = await tx
      .insert(memberships)
      .values({ ...audit(tenantId), userId: user.id, roleId: role.id, abilities: [] })
      .returning({ id: memberships.id });
    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        ...audit(tenantId),
        userId: user.id,
        membershipId: membership.id,
        admissionNumber: spec.admissionNumber,
        admissionDate: '2026-04-01',
        admissionType: AdmissionType.NEW,
        academicStatus: spec.academicStatus ?? AcademicStatus.ENROLLED,
        socialCategory: SocialCategory.GENERAL,
      })
      .returning({ id: studentProfiles.id });
    return { profileId: profile.id, name: spec.firstName };
  });
}

function addAcademic(
  db: DrizzleDB,
  tenantId: string,
  row: {
    studentProfileId: string;
    academicYearId: string;
    standardId: string;
    sectionId: string;
    rollNumber?: string | null;
  },
) {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [inserted] = await tx
      .insert(studentAcademics)
      .values({ ...audit(tenantId), ...row, rollNumber: row.rollNumber ?? null })
      .returning({ id: studentAcademics.id });
    return inserted.id;
  });
}

/** One institute's classes: an active year with Class 5 (A, B, C, D, E) and Class 6 (A, B). */
interface Fixture {
  yearId: string;
  planningYearId: string;
  completingYearId: string;
  archivedYearId: string;
  class5: string;
  class6: string;
  /** Five students of every order: Zoya, Arjun, Meera, Kabir enrolled; Nikhil withdrawn. */
  sectionA: string;
  /** One numbered student (after the first test's renumber). */
  sectionB: string;
  /** One student without a number. */
  sectionC: string;
  /** The movers start here. */
  sectionD: string;
  /** Roll numbers 2, 10, A1 and none, for the exam roster. */
  sectionE: string;
  class6Numbered: string;
  class6Unnumbered: string;
  planningSection: string;
  completingSection: string;
  archivedSection: string;
  students: Record<'zoya' | 'arjun' | 'meera' | 'kabir' | 'nikhil', Student>;
  academics: Record<'zoya' | 'arjun' | 'meera' | 'kabir' | 'nikhil', string>;
  sectionBAcademic: string;
  sectionCAcademic: string;
  moverAcademics: [string, string, string, string];
  planningAcademic: string;
  completingAcademic: string;
  archivedAcademic: string;
}

async function buildFixture(db: DrizzleDB, tenantId: string): Promise<Fixture> {
  const yearId = await addYear(db, tenantId, '2026-27', 'ACTIVE');
  const planningYearId = await addYear(db, tenantId, '2027-28', 'PLANNING');
  const completingYearId = await addYear(db, tenantId, '2025-26', 'COMPLETING');
  const archivedYearId = await addYear(db, tenantId, '2024-25', 'ARCHIVED');
  const class5 = await addStandard(db, tenantId, yearId, 5);
  const class6 = await addStandard(db, tenantId, yearId, 6);
  const planningClass = await addStandard(db, tenantId, planningYearId, 5);
  const completingClass = await addStandard(db, tenantId, completingYearId, 5);
  const archivedClass = await addStandard(db, tenantId, archivedYearId, 5);
  const in5 = { academicYearId: yearId, standardId: class5 };
  const in6 = { academicYearId: yearId, standardId: class6 };
  const sectionA = await addSection(db, tenantId, in5, 'A');
  const sectionB = await addSection(db, tenantId, in5, 'B');
  const sectionC = await addSection(db, tenantId, in5, 'C');
  const sectionD = await addSection(db, tenantId, in5, 'D');
  const sectionE = await addSection(db, tenantId, in5, 'E');
  const class6Numbered = await addSection(db, tenantId, in6, 'A');
  const class6Unnumbered = await addSection(db, tenantId, in6, 'B');
  const planningSection = await addSection(
    db,
    tenantId,
    { academicYearId: planningYearId, standardId: planningClass },
    'A',
  );
  const completingSection = await addSection(
    db,
    tenantId,
    { academicYearId: completingYearId, standardId: completingClass },
    'A',
  );
  const archivedSection = await addSection(
    db,
    tenantId,
    { academicYearId: archivedYearId, standardId: archivedClass },
    'A',
  );

  const student = (spec: StudentSpec) => addStudent(db, tenantId, spec);
  const students = {
    zoya: await student({
      firstName: 'Zoya',
      lastName: 'Khan',
      gender: Gender.FEMALE,
      admissionNumber: '2',
    }),
    arjun: await student({
      firstName: 'Arjun',
      lastName: 'Rao',
      gender: Gender.MALE,
      admissionNumber: '10',
    }),
    meera: await student({
      firstName: 'meera',
      lastName: 'Iyer',
      gender: Gender.FEMALE,
      admissionNumber: '1',
    }),
    kabir: await student({
      firstName: 'Kabir',
      lastName: 'Das',
      gender: Gender.MALE,
      admissionNumber: '3',
    }),
    nikhil: await student({
      firstName: 'Nikhil',
      lastName: 'Jain',
      gender: Gender.MALE,
      admissionNumber: '4',
      academicStatus: AcademicStatus.WITHDRAWN,
    }),
  };
  const inA = { academicYearId: yearId, standardId: class5, sectionId: sectionA };
  const academics = {
    zoya: await addAcademic(db, tenantId, { ...inA, studentProfileId: students.zoya.profileId }),
    arjun: await addAcademic(db, tenantId, { ...inA, studentProfileId: students.arjun.profileId }),
    meera: await addAcademic(db, tenantId, { ...inA, studentProfileId: students.meera.profileId }),
    kabir: await addAcademic(db, tenantId, { ...inA, studentProfileId: students.kabir.profileId }),
    nikhil: await addAcademic(db, tenantId, {
      ...inA,
      studentProfileId: students.nikhil.profileId,
      rollNumber: '9',
    }),
  };

  const other = (name: string) =>
    student({
      firstName: name,
      lastName: 'Verma',
      gender: Gender.FEMALE,
      admissionNumber: `X-${randomUUID().slice(0, 8)}`,
    });
  const place = async (
    where: { academicYearId: string; standardId: string; sectionId: string },
    rollNumber: string | null,
  ) =>
    addAcademic(db, tenantId, {
      ...where,
      studentProfileId: (await other('Other')).profileId,
      rollNumber,
    });

  const sectionBAcademic = await place({ ...in5, sectionId: sectionB }, null);
  const sectionCAcademic = await place({ ...in5, sectionId: sectionC }, null);
  const moverAcademics: [string, string, string, string] = [
    await place({ ...in5, sectionId: sectionD }, '1'),
    await place({ ...in5, sectionId: sectionD }, '2'),
    await place({ ...in5, sectionId: sectionD }, '3'),
    await place({ ...in5, sectionId: sectionD }, '4'),
  ];
  for (const roll of ['10', 'A1', '2', null]) await place({ ...in5, sectionId: sectionE }, roll);
  await place({ ...in6, sectionId: class6Numbered }, '3');
  await place({ ...in6, sectionId: class6Unnumbered }, null);
  const planningAcademic = await place(
    { academicYearId: planningYearId, standardId: planningClass, sectionId: planningSection },
    null,
  );
  const completingAcademic = await place(
    { academicYearId: completingYearId, standardId: completingClass, sectionId: completingSection },
    '1',
  );
  const archivedAcademic = await place(
    { academicYearId: archivedYearId, standardId: archivedClass, sectionId: archivedSection },
    '1',
  );

  return {
    yearId,
    planningYearId,
    completingYearId,
    archivedYearId,
    class5,
    class6,
    sectionA,
    sectionB,
    sectionC,
    sectionD,
    sectionE,
    class6Numbered,
    class6Unnumbered,
    planningSection,
    completingSection,
    archivedSection,
    students,
    academics,
    sectionBAcademic,
    sectionCAcademic,
    moverAcademics,
    planningAcademic,
    completingAcademic,
    archivedAcademic,
  };
}

describe('student roll numbers (ROV-406)', () => {
  let result: IntegrationAppResult;
  let instA: TestInstitute;
  let instB: TestInstitute;
  let tokenA: string;
  let a: Fixture;
  let b: Fixture;

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [instB, b],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  /** Every year record and roll sequence of both institutes. */
  const snapshot = () =>
    asAdmin(async (tx) => {
      const tenants = [instA.tenantId, instB.tenantId];
      return {
        academics: await tx
          .select({
            id: studentAcademics.id,
            sectionId: studentAcademics.sectionId,
            rollNumber: studentAcademics.rollNumber,
            version: studentAcademics.version,
          })
          .from(studentAcademics)
          .where(inArray(studentAcademics.tenantId, tenants))
          .orderBy(asc(studentAcademics.id)),
        sequences: await tx
          .select({
            tenantId: tenantSequences.tenantId,
            sequenceName: tenantSequences.sequenceName,
            currentValue: tenantSequences.currentValue,
          })
          .from(tenantSequences)
          .where(inArray(tenantSequences.tenantId, tenants))
          .orderBy(asc(tenantSequences.sequenceName)),
      };
    });

  const record = (id: string) =>
    asAdmin(async (tx) => {
      const [row] = await tx
        .select({
          sectionId: studentAcademics.sectionId,
          rollNumber: studentAcademics.rollNumber,
          version: studentAcademics.version,
        })
        .from(studentAcademics)
        .where(eq(studentAcademics.id, id));
      return row;
    });

  /** Roll number per student first name in section A. */
  const sectionANumbers = async () => {
    const rows = await asAdmin((tx) =>
      tx
        .select({ id: studentAcademics.id, rollNumber: studentAcademics.rollNumber })
        .from(studentAcademics)
        .where(eq(studentAcademics.sectionId, a.sectionA)),
    );
    const byId = new Map(rows.map((row) => [row.id, row.rollNumber]));
    return Object.fromEntries(
      Object.entries(a.academics).map(([name, id]) => [name, byId.get(id) ?? null]),
    );
  };

  const renumber = (input: Record<string, unknown>, token = tokenA) =>
    request<{ renumberSectionRollNumbers: number }>({
      query: RENUMBER,
      variables: { input },
      token,
    });

  const updateRoll = async (
    studentAcademicId: string,
    rollNumber: string | null,
    token = tokenA,
  ) => {
    const { version } = await record(studentAcademicId);
    return request<{ updateStudentRollNumber: { id: string; rollNumber: string | null } }>({
      query: UPDATE_ROLL,
      variables: { input: { studentAcademicId, rollNumber, version } },
      token,
    });
  };

  const sequenceValue = async (sectionId: string, academicYearId: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({ value: tenantSequences.currentValue })
        .from(tenantSequences)
        .where(eq(tenantSequences.sequenceName, `roll_no:${sectionId}:${academicYearId}`)),
    );
    return row?.value ?? null;
  };

  /** A role that may change students only in the sections it is class teacher of. */
  const sectionTeacher = async (sectionId: string) => {
    const teacher = await createTestTeacher(result.db, instA.tenantId);
    const inOwnSections = { sectionId: { $in: '$user.assignedSections' } };
    const abilities: AbilityRule[] = [
      { action: 'read', subject: 'Student', conditions: inOwnSections },
      { action: 'update', subject: 'Student', conditions: inOwnSections },
    ];
    await asAdmin(async (tx) => {
      await tx.update(roles).set({ abilities }).where(eq(roles.id, teacher.roleId));
      await tx
        .update(sections)
        .set({ classTeacherId: teacher.membershipId })
        .where(eq(sections.id, sectionId));
    });
    return createInstituteToken({
      sub: teacher.userId,
      tenantId: instA.tenantId,
      membershipId: teacher.membershipId,
      roleId: teacher.roleId,
    });
  };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    instA = await createTestInstitute(result.db);
    instB = await createTestInstitute(result.db);
    tokenA = createInstituteToken({
      sub: instA.userId,
      tenantId: instA.tenantId,
      membershipId: instA.membershipId,
      roleId: instA.roleId,
    });
    a = await buildFixture(result.db, instA.tenantId);
    b = await buildFixture(result.db, instB.tenantId);
  });

  afterAll(async () => {
    await result?.close();
  });

  describe('renumberSectionRollNumbers', () => {
    it('numbers the enrolled students 1..n by name, clears the others and sets the sequence', async () => {
      const res = await renumber({ sectionId: a.sectionA, academicYearId: a.yearId });

      expect(res.errors).toBeUndefined();
      expect(res.data?.renumberSectionRollNumbers).toBe(4);
      expect(await sectionANumbers()).toEqual({
        arjun: '1',
        kabir: '2',
        meera: '3',
        zoya: '4',
        nikhil: null,
      });
      expect(await sequenceValue(a.sectionA, a.yearId)).toBe(4n);
    });

    it.each([
      ['NAME', { arjun: '1', kabir: '2', meera: '3', zoya: '4' }],
      ['ADMISSION_NUMBER', { meera: '1', zoya: '2', kabir: '3', arjun: '4' }],
      ['GIRLS_FIRST', { meera: '1', zoya: '2', arjun: '3', kabir: '4' }],
      ['BOYS_FIRST', { arjun: '1', kabir: '2', meera: '3', zoya: '4' }],
    ] as const)('orders by %s', async (order, expected) => {
      const res = await renumber({ sectionId: a.sectionA, academicYearId: a.yearId, order });

      expect(res.errors).toBeUndefined();
      expect(await sectionANumbers()).toEqual({ ...expected, nikhil: null });
    });

    it('leaves one audit row naming the section and the order', async () => {
      const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');

      await renumber({ sectionId: a.sectionA, academicYearId: a.yearId, order: 'GIRLS_FIRST' });

      const rows = emit.mock.calls
        .map(([payload]) => payload)
        .filter((payload) => payload.action === 'renumberSectionRollNumbers');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(
        expect.objectContaining({
          entityType: 'Section',
          entityId: a.sectionA,
          metadata: expect.objectContaining({
            input: {
              input: expect.objectContaining({ sectionId: a.sectionA, order: 'GIRLS_FIRST' }),
            },
          }),
        }),
      );
      emit.mockRestore();
    });

    it('lets the next number given continue after the last one, skipping a typed one', async () => {
      await renumber({ sectionId: a.sectionA, academicYearId: a.yearId, order: 'NAME' });
      const typed = await updateRoll(a.academics.zoya, '5');
      expect(typed.errors).toBeUndefined();

      const next = await withTenant(
        result.db,
        mkInstituteCtx(instA.tenantId, ORIGIN),
        async (tx) => {
          await lockSectionForPlacement(tx, a.sectionA);
          return nextRollNumber(tx, instA.tenantId, a.sectionA, a.yearId);
        },
      );

      expect(next).toBe('6');
      expect(await sequenceValue(a.sectionA, a.yearId)).toBe(6n);
    });

    it.each([
      [
        'sectionId',
        () => ({ sectionId: b.sectionA, academicYearId: a.yearId }),
        ErrorCode.SECTION_NOT_FOUND,
      ],
      [
        'academicYearId',
        () => ({ sectionId: a.sectionA, academicYearId: b.yearId }),
        ErrorCode.ACADEMIC_YEAR_NOT_FOUND,
      ],
    ] as const)(
      'refuses a %s of another institute and writes nothing',
      async (_field, input, code) => {
        const before = await snapshot();

        const res = await renumber(input());

        expect(res.errors?.[0]?.extensions?.code).toBe(code);
        expect(res.data).toBeNull();
        expect(await snapshot()).toEqual(before);
      },
    );

    it('refuses a section of another year of the institute', async () => {
      const res = await renumber({ sectionId: a.planningSection, academicYearId: a.yearId });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.SECTION_NOT_FOUND);
    });

    it.each([
      [
        'completing',
        () => ({ sectionId: a.completingSection, academicYearId: a.completingYearId }),
      ],
      ['archived', () => ({ sectionId: a.archivedSection, academicYearId: a.archivedYearId })],
    ] as const)('refuses a %s year and writes nothing', async (_status, input) => {
      const before = await snapshot();

      const res = await renumber(input());

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ACADEMIC_YEAR_CLOSED);
      expect(await snapshot()).toEqual(before);
    });

    it('numbers a section of a planned year', async () => {
      const res = await renumber({
        sectionId: a.planningSection,
        academicYearId: a.planningYearId,
      });

      expect(res.data?.renumberSectionRollNumbers).toBe(1);
      expect((await record(a.planningAcademic)).rollNumber).toBe('1');
    });

    it('allows a role limited to its sections in its own section and refuses another', async () => {
      const token = await sectionTeacher(a.sectionC);
      const before = await snapshot();

      const refused = await renumber({ sectionId: a.sectionA, academicYearId: a.yearId }, token);
      expect(refused.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect(await snapshot()).toEqual(before);

      const allowed = await renumber({ sectionId: a.sectionC, academicYearId: a.yearId }, token);
      expect(allowed.errors).toBeUndefined();
      expect((await record(a.sectionCAcademic)).rollNumber).toBe('1');
      // Put section C back to unnumbered for the section-change tests.
      await asAdmin((tx) =>
        tx
          .update(studentAcademics)
          .set({ rollNumber: null })
          .where(eq(studentAcademics.id, a.sectionCAcademic)),
      );
    });

    it('refuses a role without update Student', async () => {
      const teacher = await createTestTeacher(result.db, instA.tenantId);
      const token = createInstituteToken({
        sub: teacher.userId,
        tenantId: instA.tenantId,
        membershipId: teacher.membershipId,
        roleId: teacher.roleId,
      });

      const res = await renumber({ sectionId: a.sectionA, academicYearId: a.yearId }, token);

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('updateStudentRollNumber', () => {
    it('refuses a number another student of the section holds and names the holder', async () => {
      await renumber({ sectionId: a.sectionA, academicYearId: a.yearId, order: 'NAME' });
      const before = await snapshot();

      const res = await updateRoll(a.academics.kabir, ' 1 ');

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ROLL_NUMBER_TAKEN);
      expect(res.errors?.[0]?.extensions?.holderStudentProfileId).toBe(a.students.arjun.profileId);
      expect(await snapshot()).toEqual(before);
    });

    it('accepts the same number in another section and in another year', async () => {
      const otherSection = await updateRoll(a.sectionBAcademic, '1');
      const otherYear = await updateRoll(a.planningAcademic, '1');

      expect(otherSection.errors).toBeUndefined();
      expect(otherSection.data?.updateStudentRollNumber.rollNumber).toBe('1');
      expect(otherYear.errors).toBeUndefined();
      expect((await record(a.planningAcademic)).rollNumber).toBe('1');
    });

    it('trims a typed number, takes letters, and removes the number when blank', async () => {
      const typed = await updateRoll(a.academics.nikhil, '  B12 ');
      expect(typed.data?.updateStudentRollNumber.rollNumber).toBe('B12');

      const removed = await updateRoll(a.academics.nikhil, '   ');
      expect(removed.errors).toBeUndefined();
      expect((await record(a.academics.nikhil)).rollNumber).toBeNull();
    });

    it.each([['12345678901'], ['12-3'], ['रोल']])('refuses %s', async (value) => {
      const res = await updateRoll(a.academics.nikhil, value);

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('refuses a stale version', async () => {
      const { version } = await record(a.academics.nikhil);

      const res = await request({
        query: UPDATE_ROLL,
        variables: {
          input: { studentAcademicId: a.academics.nikhil, rollNumber: '7', version: version - 1 },
        },
        token: tokenA,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.CONCURRENT_MODIFICATION);
    });

    it('refuses a year record of another institute and writes nothing', async () => {
      const before = await snapshot();

      const res = await request({
        query: UPDATE_ROLL,
        variables: { input: { studentAcademicId: b.academics.arjun, rollNumber: '7', version: 1 } },
        token: tokenA,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.STUDENT_ACADEMIC_NOT_FOUND);
      expect(res.data).toBeNull();
      expect(await snapshot()).toEqual(before);
    });

    it.each([
      ['completing', () => a.completingAcademic],
      ['archived', () => a.archivedAcademic],
    ] as const)('refuses a %s year', async (_status, id) => {
      const res = await updateRoll(id(), '2');

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.ACADEMIC_YEAR_CLOSED);
      expect((await record(id())).rollNumber).toBe('1');
    });

    it('allows a role limited to its sections in its own section and refuses another', async () => {
      const token = await sectionTeacher(a.sectionB);

      const refused = await updateRoll(a.academics.nikhil, '8', token);
      expect(refused.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect((await record(a.academics.nikhil)).rollNumber).toBeNull();

      const allowed = await updateRoll(a.sectionBAcademic, '8', token);
      expect(allowed.errors).toBeUndefined();
      expect((await record(a.sectionBAcademic)).rollNumber).toBe('8');
    });

    it('is refused by the unique index when the institute role writes a duplicate directly', async () => {
      await renumber({ sectionId: a.sectionA, academicYearId: a.yearId, order: 'NAME' });
      const newcomer = await addStudent(result.db, instA.tenantId, {
        firstName: 'Newcomer',
        lastName: 'Shah',
        gender: Gender.MALE,
        admissionNumber: `N-${randomUUID().slice(0, 8)}`,
      });

      const failure = await withTenant(result.db, mkInstituteCtx(instA.tenantId, ORIGIN), (tx) =>
        tx.insert(studentAcademics).values({
          tenantId: instA.tenantId,
          createdBy: instA.userId,
          updatedBy: instA.userId,
          studentProfileId: newcomer.profileId,
          academicYearId: a.yearId,
          standardId: a.class5,
          sectionId: a.sectionA,
          rollNumber: '1',
        }),
      ).then(
        () => null,
        (error: unknown) => error,
      );

      expect(uniqueViolationConstraint(failure)).toBe(ROLL_NUMBER_UNIQUE_INDEX);
    });
  });

  describe('section and class changes', () => {
    it('gives a student moving to a numbered section the next number', async () => {
      await renumber({ sectionId: a.sectionB, academicYearId: a.yearId });
      const [mover] = a.moverAcademics;

      const res = await request({
        query: CHANGE_SECTION,
        variables: { input: { studentAcademicId: mover, newSectionId: a.sectionB } },
        token: tokenA,
      });

      expect(res.errors).toBeUndefined();
      expect(await record(mover)).toEqual(
        expect.objectContaining({ sectionId: a.sectionB, rollNumber: '2' }),
      );
    });

    it('clears the number of a student moving to a section without numbers', async () => {
      const mover = a.moverAcademics[1];

      const res = await request({
        query: CHANGE_SECTION,
        variables: { input: { studentAcademicId: mover, newSectionId: a.sectionC } },
        token: tokenA,
      });

      expect(res.errors).toBeUndefined();
      expect(await record(mover)).toEqual(
        expect.objectContaining({ sectionId: a.sectionC, rollNumber: null }),
      );
    });

    it('gives a student changing class the next number of a numbered section', async () => {
      const mover = a.moverAcademics[2];

      const res = await request({
        query: CHANGE_CLASS,
        variables: {
          input: { studentAcademicId: mover, standardId: a.class6, sectionId: a.class6Numbered },
        },
        token: tokenA,
      });

      expect(res.errors).toBeUndefined();
      // Class 6 A holds 3 but has no sequence yet: the series starts at 1.
      expect(await record(mover)).toEqual(
        expect.objectContaining({ sectionId: a.class6Numbered, rollNumber: '1' }),
      );
    });

    it('clears the number of a student changing class to a section without numbers', async () => {
      const mover = a.moverAcademics[3];

      const res = await request({
        query: CHANGE_CLASS,
        variables: {
          input: { studentAcademicId: mover, standardId: a.class6, sectionId: a.class6Unnumbered },
        },
        token: tokenA,
      });

      expect(res.errors).toBeUndefined();
      expect(await record(mover)).toEqual(
        expect.objectContaining({ sectionId: a.class6Unnumbered, rollNumber: null }),
      );
    });
  });

  describe('exam roster order', () => {
    it('lists digit-only numbers as numbers, then other values, then none', async () => {
      const roster = await requestContext.run(
        {
          tenantId: instA.tenantId,
          resellerId: null,
          userId: instA.userId,
          scope: 'institute',
          impersonatorId: null,
          correlationId: randomUUID(),
        },
        () => result.app.get(ExaminationRepository).listSectionRoster(a.sectionE, a.yearId),
      );

      expect(roster.map((row) => row.rollNumber)).toEqual(['2', '10', 'A1', null]);
    });

    it.each([
      ['asc', ['2', '10', 'A1', null]],
      ['desc', ['10', '2', 'A1', null]],
    ] as const)('orders the student list by roll number %s the same way', async (dir, expected) => {
      const res = await request<{
        listStudents: { edges: { node: { rollNumber: string | null } }[] };
      }>({
        query: LIST_STUDENTS,
        variables: {
          filter: { sectionId: a.sectionE, academicYearId: a.yearId, orderBy: `rollNumber:${dir}` },
        },
        token: tokenA,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.listStudents.edges.map((edge) => edge.node.rollNumber)).toEqual(expected);
    });
  });

  describe('student list pages', () => {
    type ListPage = {
      listStudents: {
        edges: { node: { id: string; admissionNumber: string; rollNumber: string | null } }[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    };
    const listPage = (orderBy: string, extra: { first?: number; after?: string } = {}) =>
      request<ListPage>({
        query: LIST_STUDENTS,
        variables: {
          filter: { sectionId: a.sectionE, academicYearId: a.yearId, orderBy, ...extra },
        },
        token: tokenA,
      });

    it.each(['rollNumber:asc', 'admissionNumber:desc'])(
      'pages through the list ordered by %s without skipping or repeating a row',
      async (orderBy) => {
        const whole = await listPage(orderBy);
        const all = whole.data?.listStudents.edges.map((edge) => edge.node.id) ?? [];
        expect(all.length).toBeGreaterThanOrEqual(3);

        const first = await listPage(orderBy, { first: 2 });
        expect(first.errors).toBeUndefined();
        const firstPage = first.data?.listStudents;
        expect(firstPage?.edges.map((edge) => edge.node.id)).toEqual(all.slice(0, 2));
        expect(firstPage?.pageInfo.hasNextPage).toBe(true);

        const second = await listPage(orderBy, {
          first: 2,
          after: firstPage?.pageInfo.endCursor ?? '',
        });
        expect(second.errors).toBeUndefined();
        const secondPage = second.data?.listStudents;
        expect(secondPage?.edges.map((edge) => edge.node.id)).toEqual(all.slice(2, 4));
        expect(secondPage?.pageInfo.hasNextPage).toBe(all.length > 4);
      },
    );

    it('refuses a cursor that carries no position', async () => {
      const whole = await listPage('rollNumber:asc');
      const id = whole.data?.listStudents.edges[0]?.node.id;
      const idOnly = Buffer.from(JSON.stringify({ id })).toString('base64url');

      const res = await listPage('rollNumber:asc', { first: 2, after: idOnly });

      expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
    });
  });

  it('keeps every roll number of the other institute untouched', async () => {
    const rows = await asAdmin((tx) =>
      tx
        .select({ rollNumber: studentAcademics.rollNumber })
        .from(studentAcademics)
        .where(
          and(
            eq(studentAcademics.tenantId, instB.tenantId),
            eq(studentAcademics.sectionId, b.sectionA),
          ),
        ),
    );
    expect(rows.map((row) => row.rollNumber).sort()).toEqual(['9', null, null, null, null]);
  });
});
