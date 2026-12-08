/**
 * ROV-192: a reseller reads the academic structure of its own institutes and nothing more: no
 * other reseller's institute, no person, no strength, no write.
 */
import assert from 'node:assert/strict';
import { ErrorCode, type ResellerSystemRoleName } from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  mkAdminCtx,
  mkResellerCtx,
  provisionResellerSystemRoles,
  resellerMemberships,
  resellers,
  sectionsLive,
  standards,
  standardsLive,
  subjectsLive,
  withAdmin,
  withReseller,
} from '@roviq/database';
import {
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { InstituteSetupService } from '../../../institute/management/seed/institute-setup.service.ts';

const ORIGIN = 'test:reseller-academic-tree';
const TREE = /* GraphQL */ `
  query ($id: ID!) {
    resellerInstituteAcademicTree(instituteId: $id) {
      instituteId
      academicYearId
      academicYearLabel
      standards {
        id
        name
        department
        sections { id name stream }
        subjects { id name shortName boardCode type }
      }
    }
  }
`;

interface Tree {
  instituteId: string;
  academicYearId: string | null;
  academicYearLabel: string | null;
  standards: {
    id: string;
    department: string | null;
    sections: { id: string; name: Record<string, string> }[];
    subjects: { id: string; name: string }[];
  }[];
}

describe('the academic structure of a reseller’s institute (ROV-192)', () => {
  let app: IntegrationAppResult;
  let own: TestReseller;
  let other: TestReseller;
  let institute: TestInstitute;
  let bare: TestInstitute;
  let foreign: TestInstitute;
  let platformOwned: TestInstitute;
  let yearId: string;
  let standardCount: number;

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [other, foreign, platformOwned],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);
  const asReseller = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withReseller(app.db, mkResellerCtx(own.resellerId, ORIGIN), fn);

  const tokenOf = (reseller: TestReseller, roleId = reseller.roleId) =>
    createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId,
    });

  const tree = (id: string, token = tokenOf(own)) =>
    request<{ resellerInstituteAcademicTree: Tree }>({ query: TREE, variables: { id }, token });

  const seed = async (inst: TestInstitute) => {
    const setup = app.app.get(InstituteSetupService);
    const academicYearId = await setup.createFirstAcademicYear(inst.tenantId, inst.userId);
    const { standardsCreated } = await setup.seedAcademicStructure({
      instituteId: inst.tenantId,
      academicYearId,
      type: 'SCHOOL',
      departments: ['PRIMARY'],
      board: 'CBSE',
      actorId: inst.userId,
    });
    return { academicYearId, standardsCreated };
  };

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    own = await createTestReseller(app.db);
    other = await createTestReseller(app.db);
    institute = await createTestInstitute(app.db, { resellerId: own.resellerId });
    bare = await createTestInstitute(app.db, { resellerId: own.resellerId });
    foreign = await createTestInstitute(app.db, { resellerId: other.resellerId });
    platformOwned = await createTestInstitute(app.db);
    const seeded = await seed(institute);
    yearId = seeded.academicYearId;
    standardCount = seeded.standardsCreated;
    await seed(foreign);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reads the standards with their sections and subjects', async () => {
    const res = await tree(institute.tenantId);

    expect(res.errors).toBeUndefined();
    const got = res.data?.resellerInstituteAcademicTree;
    assert(got);
    expect(got).toMatchObject({ instituteId: institute.tenantId, academicYearId: yearId });
    expect(got.standards).toHaveLength(standardCount);
    const subjectRows = await asAdmin((tx) =>
      tx
        .select({ id: subjectsLive.id })
        .from(subjectsLive)
        .where(eq(subjectsLive.tenantId, institute.tenantId))
        .orderBy(subjectsLive.name, subjectsLive.id),
    );
    const byName = subjectRows.map((row) => row.id);
    for (const standard of got.standards) {
      expect(standard.department).toBe('PRIMARY');
      expect(standard.sections.map((s) => s.name.en)).toEqual(['A', 'B', 'C', 'D']);
      expect(standard.subjects.length).toBeGreaterThan(0);
      // The order is the database's: its collation is not JavaScript's.
      const shown = new Set(standard.subjects.map((s) => s.id));
      expect(standard.subjects.map((s) => s.id)).toEqual(byName.filter((id) => shown.has(id)));
    }
  });

  it('shows the active year, not a later one that is being planned', async () => {
    await asAdmin(async (tx) => {
      const [year] = await tx
        .select({ startDate: academicYears.startDate })
        .from(academicYears)
        .where(eq(academicYears.id, yearId));
      assert(year);
      const start = Number(year.startDate.slice(0, 4)) + 1;
      await tx.update(academicYears).set({ isActive: true }).where(eq(academicYears.id, yearId));
      await tx.insert(academicYears).values({
        tenantId: institute.tenantId,
        label: `${start}-${String(start + 1).slice(2)}`,
        startDate: `${start}-04-01`,
        endDate: `${start + 1}-03-31`,
        createdBy: institute.userId,
        updatedBy: institute.userId,
      });
    });

    const res = await tree(institute.tenantId);

    expect(res.data?.resellerInstituteAcademicTree.academicYearId).toBe(yearId);
  });

  it('shows the most recent year, with its label, when none is active', async () => {
    const inst = await createTestInstitute(app.db, { resellerId: own.resellerId });
    const year = (label: string, start: number) => ({
      tenantId: inst.tenantId,
      label,
      startDate: `${start}-04-01`,
      endDate: `${start + 1}-03-31`,
      createdBy: inst.userId,
      updatedBy: inst.userId,
    });
    const years = await asAdmin((tx) =>
      tx
        .insert(academicYears)
        .values([year('2031-32', 2031), year('2033-34', 2033), year('2032-33', 2032)])
        .returning({ id: academicYears.id, label: academicYears.label }),
    );

    const res = await tree(inst.tenantId);

    expect(res.data?.resellerInstituteAcademicTree).toMatchObject({
      academicYearId: years.find((y) => y.label === '2033-34')?.id,
      academicYearLabel: '2033-34',
    });
  });

  it('is empty for an institute without an academic year', async () => {
    const res = await tree(bare.tenantId);

    expect(res.data?.resellerInstituteAcademicTree).toEqual({
      instituteId: bare.tenantId,
      academicYearId: null,
      academicYearLabel: null,
      standards: [],
    });
  });

  it.each([
    ['another reseller’s institute', () => foreign.tenantId],
    ['an institute of no reseller', () => platformOwned.tenantId],
  ])('does not find %s', async (_name, id) => {
    const res = await tree(id());

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.INSTITUTE_NOT_FOUND);
    expect(res.data ?? null).toBeNull();
  });

  it.each<[ResellerSystemRoleName, string | undefined]>([
    ['reseller_full_admin', undefined],
    ['reseller_support_admin', ErrorCode.FORBIDDEN],
    ['reseller_viewer', ErrorCode.FORBIDDEN],
  ])('a %s answers %s', async (role, code) => {
    const reseller = await createTestReseller(app.db);
    const inst = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    const roleIds = await asAdmin(async (tx) => {
      const ids = await provisionResellerSystemRoles(tx, reseller.resellerId, reseller.userId);
      await tx
        .update(resellerMemberships)
        .set({ roleId: ids[role], abilities: [] })
        .where(eq(resellerMemberships.id, reseller.membershipId));
      return ids;
    });

    const res = await tree(inst.tenantId, tokenOf(reseller, roleIds[role]));

    expect(res.errors?.[0]?.extensions?.code).toBe(code);
  });

  it('a suspended reseller is refused', async () => {
    const reseller = await createTestReseller(app.db);
    const inst = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    await asAdmin((tx) =>
      tx
        .update(resellers)
        .set({ status: 'SUSPENDED' })
        .where(eq(resellers.id, reseller.resellerId)),
    );

    const res = await tree(inst.tenantId, tokenOf(reseller));

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('as the database role, no row of another reseller’s institute is visible and none is written', async () => {
    const rows = await asReseller(async (tx) => ({
      standards: await tx
        .select({ id: standardsLive.id })
        .from(standardsLive)
        .where(eq(standardsLive.tenantId, foreign.tenantId)),
      sections: await tx
        .select({ id: sectionsLive.id })
        .from(sectionsLive)
        .where(eq(sectionsLive.tenantId, foreign.tenantId)),
      subjects: await tx
        .select({ id: subjectsLive.id })
        .from(subjectsLive)
        .where(eq(subjectsLive.tenantId, foreign.tenantId)),
    }));
    expect(rows).toEqual({ standards: [], sections: [], subjects: [] });

    await expect(
      asReseller((tx) =>
        tx
          .update(standards)
          .set({ numericOrder: 99 })
          .where(eq(standards.tenantId, institute.tenantId)),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
