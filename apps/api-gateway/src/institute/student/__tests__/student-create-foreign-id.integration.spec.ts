/**
 * ROV-293: createStudent refuses an academic year, class, section or guardian of another institute
 * and writes nothing in either institute.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ROLE_ABILITIES,
  DefaultRoles,
  ErrorCode,
  GuardianRelationship,
} from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  guardianProfiles,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, or } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:student-create-foreign-id';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const CREATE_STUDENT = /* GraphQL */ `
  mutation CreateStudent($input: CreateStudentInput!) {
    createStudent(input: $input) {
      id
    }
  }
`;

interface Placement {
  academicYearId: string;
  standardId: string;
  sectionId: string;
}

interface Institute {
  base: TestInstitute;
  place: Placement;
  guardianProfileId: string;
}

async function setUpInstitute(db: DrizzleDB): Promise<Institute> {
  const base = await createTestInstitute(db);
  const rows = await withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    await tx.insert(roles).values({
      name: { en: DefaultRoles.Student },
      scope: 'institute',
      tenantId: base.tenantId,
      abilities: [],
      isDefault: false,
      isSystem: false,
      ...BY,
    });
    const [year] = await tx
      .insert(academicYears)
      .values({
        tenantId: base.tenantId,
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
        tenantId: base.tenantId,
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
        tenantId: base.tenantId,
        standardId: standard.id,
        academicYearId: year.id,
        name: { en: 'A' },
        displayLabel: 'Class 5-A',
        capacity: 40,
        ...BY,
      })
      .returning({ id: sections.id });
    // Any member can stand for the guardian: only the profile row is read.
    const [guardian] = await tx
      .insert(guardianProfiles)
      .values({
        tenantId: base.tenantId,
        userId: base.userId,
        membershipId: base.membershipId,
        ...BY,
      })
      .returning({ id: guardianProfiles.id });
    return {
      place: { academicYearId: year.id, standardId: standard.id, sectionId: section.id },
      guardianProfileId: guardian.id,
    };
  });
  return { base, ...rows };
}

describe('createStudent: ids of another institute (ROV-293)', () => {
  let result: IntegrationAppResult;
  let a: Institute;
  let b: Institute;
  let tokenA: string;
  let clerkTokenA: string;

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [b],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  /** Everything a student create writes in an institute, and the users the caller created. */
  const writtenIn = (inst: TestInstitute) =>
    asAdmin(async (tx) => ({
      users: await tx
        .select({ id: users.id })
        .from(users)
        .where(or(eq(users.createdBy, inst.userId), eq(users.originTenantId, inst.tenantId))),
      memberships: await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(eq(memberships.tenantId, inst.tenantId)),
      copies: await tx
        .select({ id: tenantUserProfiles.id })
        .from(tenantUserProfiles)
        .where(eq(tenantUserProfiles.tenantId, inst.tenantId)),
      profiles: await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(eq(studentProfiles.tenantId, inst.tenantId)),
      academics: await tx
        .select({ id: studentAcademics.id })
        .from(studentAcademics)
        .where(eq(studentAcademics.tenantId, inst.tenantId)),
      guardians: await tx
        .select({ id: guardianProfiles.id, updatedAt: guardianProfiles.updatedAt })
        .from(guardianProfiles)
        .where(eq(guardianProfiles.tenantId, inst.tenantId)),
      links: await tx
        .select({ id: studentGuardianLinks.id })
        .from(studentGuardianLinks)
        .where(eq(studentGuardianLinks.tenantId, inst.tenantId)),
    }));

  /** The other institute's year, class and section rows, and any record that points at them. */
  const foreignRows = () =>
    asAdmin(async (tx) => ({
      year: await tx
        .select()
        .from(academicYears)
        .where(eq(academicYears.id, b.place.academicYearId)),
      standard: await tx.select().from(standards).where(eq(standards.id, b.place.standardId)),
      section: await tx.select().from(sections).where(eq(sections.id, b.place.sectionId)),
      pointing: await tx
        .select({ id: studentAcademics.id })
        .from(studentAcademics)
        .where(
          or(
            eq(studentAcademics.academicYearId, b.place.academicYearId),
            eq(studentAcademics.standardId, b.place.standardId),
            eq(studentAcademics.sectionId, b.place.sectionId),
          ),
        ),
    }));

  const create = (place: Placement, guardian?: Record<string, unknown>, token = tokenA) =>
    request<{ createStudent: { id: string } }>({
      query: CREATE_STUDENT,
      variables: {
        input: { firstName: { en: 'Aarav' }, lastName: { en: 'Mehta' }, guardian, ...place },
      },
      token,
    });

  /** A member of institute A with the default admin clerk role (ROV-411). */
  const addClerk = (inst: TestInstitute) =>
    asAdmin(async (tx) => {
      const suffix = randomUUID().slice(0, 8);
      const [role] = await tx
        .insert(roles)
        .values({
          name: { en: DefaultRoles.AdminClerk },
          scope: 'institute',
          tenantId: inst.tenantId,
          abilities: DEFAULT_ROLE_ABILITIES.admin_clerk,
          isDefault: false,
          isSystem: false,
          ...BY,
        })
        .returning({ id: roles.id });
      const [user] = await tx
        .insert(users)
        .values({
          email: `rov411_${suffix}@test.local`,
          username: `rov411_${suffix}`,
          passwordHash: 'not-a-real-hash',
          ...BY,
        })
        .returning({ id: users.id });
      await tx
        .insert(tenantUserProfiles)
        .values({ tenantId: inst.tenantId, userId: user.id, firstName: { en: 'Rekha' }, ...BY });
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: user.id, roleId: role.id, tenantId: inst.tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      return createInstituteToken({
        sub: user.id,
        tenantId: inst.tenantId,
        membershipId: membership.id,
        roleId: role.id,
      });
    });

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await setUpInstitute(result.db);
    b = await setUpInstitute(result.db);
    tokenA = createInstituteToken({
      sub: a.base.userId,
      tenantId: a.base.tenantId,
      membershipId: a.base.membershipId,
      roleId: a.base.roleId,
    });
    clerkTokenA = await addClerk(a.base);
  });

  afterAll(async () => {
    await result?.close();
  });

  it('should create a student with its own year, class and section', async () => {
    const res = await create(a.place);

    expect(res.errors).toBeUndefined();
    assert(res.data);
    const [academic] = await asAdmin((tx) =>
      tx
        .select({
          academicYearId: studentAcademics.academicYearId,
          standardId: studentAcademics.standardId,
          sectionId: studentAcademics.sectionId,
        })
        .from(studentAcademics)
        .where(eq(studentAcademics.studentProfileId, res.data?.createStudent.id ?? '')),
    );
    expect(academic).toEqual(a.place);
  });

  it.each([
    ['academicYearId', ErrorCode.ACADEMIC_YEAR_NOT_FOUND],
    ['standardId', ErrorCode.STANDARD_NOT_FOUND],
    ['sectionId', ErrorCode.SECTION_NOT_FOUND],
  ] as const)(
    'should refuse %s of another institute and write nothing in either institute',
    async (field, code) => {
      const ownBefore = await writtenIn(a.base);
      const otherBefore = await writtenIn(b.base);
      const foreignBefore = await foreignRows();

      const res = await create({ ...a.place, [field]: b.place[field] });

      expect(res.errors?.[0]?.extensions?.code).toBe(code);
      expect(res.data).toBeNull();
      expect(await foreignRows()).toEqual(foreignBefore);
      expect(await writtenIn(b.base)).toEqual(otherBefore);
      expect(await writtenIn(a.base)).toEqual(ownBefore);
    },
  );

  it('should refuse a guardian of another institute and write nothing in either institute', async () => {
    const link = { relationship: GuardianRelationship.FATHER };
    const ownBefore = await writtenIn(a.base);
    const otherBefore = await writtenIn(b.base);

    const res = await create(a.place, { ...link, guardianProfileId: b.guardianProfileId });

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.GUARDIAN_NOT_FOUND);
    expect(res.data).toBeNull();
    expect(await writtenIn(b.base)).toEqual(otherBefore);
    expect(await writtenIn(a.base)).toEqual(ownBefore);

    const own = await create(a.place, { ...link, guardianProfileId: a.guardianProfileId });
    expect(own.errors).toBeUndefined();
  });

  it('should refuse a guardian of another institute to an admin clerk and write nothing', async () => {
    const link = { relationship: GuardianRelationship.FATHER };
    const ownBefore = await writtenIn(a.base);
    const otherBefore = await writtenIn(b.base);

    const res = await create(
      a.place,
      { ...link, guardianProfileId: b.guardianProfileId },
      clerkTokenA,
    );

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.GUARDIAN_NOT_FOUND);
    expect(res.data).toBeNull();
    expect(await writtenIn(b.base)).toEqual(otherBefore);
    expect(await writtenIn(a.base)).toEqual(ownBefore);

    const own = await create(
      a.place,
      { ...link, guardianProfileId: a.guardianProfileId },
      clerkTokenA,
    );
    expect(own.errors).toBeUndefined();
  });
});
