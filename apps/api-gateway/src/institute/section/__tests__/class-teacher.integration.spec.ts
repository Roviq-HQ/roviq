/**
 * The class teacher of a section (ROV-193): who may be one, how one is set, changed and removed,
 * and whose name the section shows.
 */
import { randomUUID } from 'node:crypto';
import { type AbilityRule, DEFAULT_ROLE_ABILITIES, ErrorCode } from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  staffProfiles,
  standards,
  tenantUserProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:class-teacher';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const OPTIONS = /* GraphQL */ `
  query ClassTeacherOptions {
    classTeacherOptions {
      membershipId
      firstName
      lastName
    }
  }
`;
const SECTIONS = /* GraphQL */ `
  query Sections($standardId: ID!) {
    sections(standardId: $standardId) {
      id
      classTeacherId
      classTeacher {
        membershipId
        firstName
        lastName
      }
    }
  }
`;
const ASSIGN = /* GraphQL */ `
  mutation AssignClassTeacher($sectionId: ID!, $classTeacherId: ID!) {
    assignClassTeacher(sectionId: $sectionId, classTeacherId: $classTeacherId) {
      classTeacherId
      classTeacher {
        membershipId
        firstName
      }
    }
  }
`;
const UPDATE = /* GraphQL */ `
  mutation UpdateSection($id: ID!, $input: UpdateSectionInput!) {
    updateSection(id: $id, input: $input) {
      classTeacherId
      classTeacher {
        membershipId
      }
    }
  }
`;
const CREATE = /* GraphQL */ `
  mutation CreateSection($input: CreateSectionInput!) {
    createSection(input: $input) {
      id
    }
  }
`;

const READS_SECTIONS: AbilityRule[] = [
  { action: 'read', subject: 'Section' },
  { action: 'read', subject: 'Standard' },
];

interface Person {
  userId: string;
  membershipId: string;
  roleId: string;
  firstName: { en: string };
}

describe('class teacher of a section (integration)', () => {
  let result: IntegrationAppResult;
  let institute: TestInstitute;
  let other: TestInstitute;
  let adminToken: string;
  let yearId: string;
  let standardId: string;
  let sectionId: string;
  let teacher: Person;
  let secondTeacher: Person;
  let suspendedTeacher: Person;
  let formerTeacher: Person;
  /** A member with no staff record, as a student or a guardian is. */
  let nonStaff: Person;
  let otherTeacher: Person;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  async function createPerson(
    tenantId: string,
    name: string,
    options: {
      staff?: 'current' | 'deleted';
      status?: 'ACTIVE' | 'SUSPENDED';
      abilities?: AbilityRule[];
    } = {},
  ): Promise<Person> {
    const suffix = randomUUID().slice(0, 8);
    return asAdmin(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: `ct_${suffix}@test.local`,
          username: `ct_${suffix}`,
          passwordHash: 'not-a-real-hash',
          originTenantId: tenantId,
          ...BY,
        })
        .returning({ id: users.id });
      const firstName = { en: `${name} ${suffix}` };
      await tx.insert(tenantUserProfiles).values({
        tenantId,
        userId: user.id,
        firstName,
        lastName: { en: 'Rao' },
        ...BY,
      });
      const abilities = options.abilities ?? READS_SECTIONS;
      const [role] = await tx
        .insert(roles)
        .values({
          tenantId,
          name: { en: `Role ${suffix}` },
          scope: 'institute',
          abilities,
          isDefault: false,
          isSystem: false,
          ...BY,
        })
        .returning({ id: roles.id });
      const [membership] = await tx
        .insert(memberships)
        .values({
          tenantId,
          userId: user.id,
          roleId: role.id,
          abilities: [],
          status: options.status ?? 'ACTIVE',
          ...BY,
        })
        .returning({ id: memberships.id });
      if (options.staff) {
        await tx.insert(staffProfiles).values({
          tenantId,
          userId: user.id,
          membershipId: membership.id,
          employeeId: `EMP-${suffix}`,
          dateOfJoining: '2025-06-01',
          ...(options.staff === 'deleted' && {
            deletedAt: new Date(),
            deletedBy: SYSTEM_USER_ID,
          }),
          ...BY,
        });
      }
      return { userId: user.id, membershipId: membership.id, roleId: role.id, firstName };
    });
  }

  const tokenOf = (person: Person) =>
    createInstituteToken({
      sub: person.userId,
      tenantId: institute.tenantId,
      membershipId: person.membershipId,
      roleId: person.roleId,
    });

  const send = <T>(query: string, variables: Record<string, unknown> = {}, token = adminToken) =>
    gqlRequest<T>(result.httpServer, { query, variables, token });

  const storedSections = () =>
    asAdmin((tx) =>
      tx
        .select({ id: sections.id, classTeacherId: sections.classTeacherId })
        .from(sections)
        .where(eq(sections.tenantId, institute.tenantId))
        .orderBy(asc(sections.id)),
    );

  const setClassTeacher = (membershipId: string | null) =>
    asAdmin(async (tx) => {
      await tx
        .update(sections)
        .set({ classTeacherId: membershipId })
        .where(eq(sections.id, sectionId));
    });

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    institute = await createTestInstitute(result.db);
    other = await createTestInstitute(result.db);
    adminToken = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });
    teacher = await createPerson(institute.tenantId, 'Meera', { staff: 'current' });
    secondTeacher = await createPerson(institute.tenantId, 'Arjun', { staff: 'current' });
    suspendedTeacher = await createPerson(institute.tenantId, 'Kiran', {
      staff: 'current',
      status: 'SUSPENDED',
    });
    formerTeacher = await createPerson(institute.tenantId, 'Leela', { staff: 'deleted' });
    nonStaff = await createPerson(institute.tenantId, 'Nisha');
    otherTeacher = await createPerson(other.tenantId, 'Farah', { staff: 'current' });
    await asAdmin(async (tx) => {
      const tenantId = institute.tenantId;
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
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 5' },
          numericOrder: 5,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const [section] = await tx
        .insert(sections)
        .values({
          tenantId,
          academicYearId: year.id,
          standardId: standard.id,
          name: { en: 'A' },
          displayLabel: 'Class 5-A',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      yearId = year.id;
      standardId = standard.id;
      sectionId = section.id;
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await setClassTeacher(null);
  });

  it('classTeacherOptions lists the current staff of the institute and nobody else', async () => {
    const res = await send<{ classTeacherOptions: { membershipId: string }[] }>(OPTIONS);

    expect(res.errors).toBeUndefined();
    expect(res.data?.classTeacherOptions.map((option) => option.membershipId).sort()).toEqual(
      [teacher.membershipId, secondTeacher.membershipId].sort(),
    );
    expect(res.data?.classTeacherOptions).toContainEqual({
      membershipId: teacher.membershipId,
      firstName: teacher.firstName,
      lastName: { en: 'Rao' },
    });
  });

  it('shows the names to a role that reads sections, and refuses it the options and a change', async () => {
    await setClassTeacher(teacher.membershipId);
    const token = tokenOf(secondTeacher);

    const read = await send<{ sections: unknown[] }>(SECTIONS, { standardId }, token);
    expect(read.errors).toBeUndefined();
    expect(read.data?.sections).toEqual([
      {
        id: sectionId,
        classTeacherId: teacher.membershipId,
        classTeacher: {
          membershipId: teacher.membershipId,
          firstName: teacher.firstName,
          lastName: { en: 'Rao' },
        },
      },
    ]);

    const before = await storedSections();
    for (const res of [
      await send(OPTIONS, {}, token),
      await send(ASSIGN, { sectionId, classTeacherId: secondTeacher.membershipId }, token),
      await send(UPDATE, { id: sectionId, input: { classTeacherId: null } }, token),
    ]) {
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect(res.data).toBeNull();
    }
    expect(await storedSections()).toEqual(before);
  });

  it('sets, changes and removes the class teacher, and answers with the new name', async () => {
    for (const person of [teacher, secondTeacher]) {
      const res = await send(ASSIGN, { sectionId, classTeacherId: person.membershipId });
      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({
        assignClassTeacher: {
          classTeacherId: person.membershipId,
          classTeacher: { membershipId: person.membershipId, firstName: person.firstName },
        },
      });
      expect(await storedSections()).toEqual([
        { id: sectionId, classTeacherId: person.membershipId },
      ]);
    }

    const removed = await send(UPDATE, { id: sectionId, input: { classTeacherId: null } });
    expect(removed.errors).toBeUndefined();
    expect(removed.data).toEqual({ updateSection: { classTeacherId: null, classTeacher: null } });
    expect(await storedSections()).toEqual([{ id: sectionId, classTeacherId: null }]);
  });

  it.each([
    ['a member with no staff record', () => nonStaff],
    ['a suspended staff member', () => suspendedTeacher],
    ['a deleted staff member', () => formerTeacher],
    ['a staff member of another institute', () => otherTeacher],
  ])('refuses %s and stores nothing', async (_who, person) => {
    const { membershipId } = person();
    const before = await storedSections();
    const emit = vi.spyOn(EventBusService.prototype, 'emit');

    for (const res of [
      await send(ASSIGN, { sectionId, classTeacherId: membershipId }),
      await send(UPDATE, { id: sectionId, input: { classTeacherId: membershipId } }),
      await send(CREATE, {
        input: {
          standardId,
          academicYearId: yearId,
          name: { en: 'Z' },
          displayLabel: '5-Z',
          classTeacherId: membershipId,
        },
      }),
    ]) {
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.MEMBERSHIP_NOT_FOUND);
      expect(res.data).toBeNull();
    }
    expect(await storedSections()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  });

  it('keeps the id but shows no name once the membership has ended', async () => {
    const leaver = await createPerson(institute.tenantId, 'Ravi', { staff: 'deleted' });
    await setClassTeacher(leaver.membershipId);
    await asAdmin(async (tx) => {
      await tx
        .update(memberships)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(memberships.id, leaver.membershipId));
    });

    const res = await send<{ sections: unknown[] }>(SECTIONS, { standardId });
    expect(res.errors).toBeUndefined();
    expect(res.data?.sections).toEqual([
      { id: sectionId, classTeacherId: leaver.membershipId, classTeacher: null },
    ]);
  });

  it('shows no name for a stored id that is not a staff membership', async () => {
    await setClassTeacher(nonStaff.membershipId);

    const res = await send<{ sections: unknown[] }>(SECTIONS, { standardId });
    expect(res.errors).toBeUndefined();
    expect(res.data?.sections).toEqual([
      { id: sectionId, classTeacherId: nonStaff.membershipId, classTeacher: null },
    ]);
  });

  it('shows a student the name of the class teacher, and nothing more of the person', async () => {
    await setClassTeacher(teacher.membershipId);
    const student = await createPerson(institute.tenantId, 'Tara', {
      abilities: DEFAULT_ROLE_ABILITIES.student,
    });
    const token = tokenOf(student);

    const res = await send<{ sections: unknown[] }>(SECTIONS, { standardId }, token);
    expect(res.errors).toBeUndefined();
    expect(res.data?.sections).toEqual([
      {
        id: sectionId,
        classTeacherId: teacher.membershipId,
        classTeacher: {
          membershipId: teacher.membershipId,
          firstName: teacher.firstName,
          lastName: { en: 'Rao' },
        },
      },
    ]);

    // The three fields above are all the type has, so no query can ask for more.
    const type = await send<{ __type: { fields: { name: string }[] } }>(
      '{ __type(name: "ClassTeacherModel") { fields { name } } }',
      {},
      token,
    );
    expect(type.data?.__type.fields.map((field) => field.name).sort()).toEqual([
      'firstName',
      'lastName',
      'membershipId',
    ]);
    expect((await send(OPTIONS, {}, token)).errors?.[0]?.extensions?.code).toBe(
      ErrorCode.FORBIDDEN,
    );
  });

  it('keeps the section for a class teacher who is deleted, and gives the name back on restore', async () => {
    const leaver = await createPerson(institute.tenantId, 'Omar', { staff: 'current' });
    await setClassTeacher(leaver.membershipId);
    const [profile] = await asAdmin((tx) =>
      tx
        .select({ id: staffProfiles.id })
        .from(staffProfiles)
        .where(eq(staffProfiles.membershipId, leaver.membershipId)),
    );
    const shown = async () =>
      (
        await send<{
          sections: { classTeacherId: string; classTeacher: { membershipId: string } | null }[];
        }>(SECTIONS, { standardId })
      ).data?.sections[0];
    const change = (operation: string) =>
      send(`mutation($id: ID!) { ${operation}(id: $id) }`, { id: profile.id });

    expect((await change('deleteStaffMember')).errors).toBeUndefined();
    expect(await shown()).toEqual({
      id: sectionId,
      classTeacherId: leaver.membershipId,
      classTeacher: null,
    });

    expect((await change('restoreStaffMember')).errors).toBeUndefined();
    expect((await shown())?.classTeacher?.membershipId).toBe(leaver.membershipId);
  });

  it('lists sections of equal display order in the same order after one is changed', async () => {
    const [second] = await asAdmin((tx) =>
      tx
        .insert(sections)
        .values({
          tenantId: institute.tenantId,
          academicYearId: yearId,
          standardId,
          name: { en: 'B' },
          displayLabel: 'Class 5-B',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id }),
    );
    const listed = async () =>
      (await send<{ sections: { id: string }[] }>(SECTIONS, { standardId })).data?.sections.map(
        (section) => section.id,
      );
    const listedByYear = async () =>
      (
        await send<{ sectionsByAcademicYear: { id: string }[] }>(
          'query($yearId: ID) { sectionsByAcademicYear(academicYearId: $yearId) { id } }',
          { yearId },
        )
      ).data?.sectionsByAcademicYear.map((section) => section.id);
    expect(await listed()).toEqual([sectionId, second.id]);

    await setClassTeacher(teacher.membershipId);
    expect(await listed()).toEqual([sectionId, second.id]);
    expect(await listedByYear()).toEqual([sectionId, second.id]);
  });
});
