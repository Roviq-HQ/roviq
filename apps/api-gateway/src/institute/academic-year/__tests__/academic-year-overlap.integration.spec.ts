/**
 * Creating an academic year over an existing one: the institute's own type decides whether the
 * dates may overlap, and only its own years count.
 */
import { InstituteType } from '@roviq/common-types';
import { academicYears, institutes, mkAdminCtx, withAdmin } from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:academic-year-overlap';

const CREATE = /* GraphQL */ `
  mutation CreateAcademicYear($input: CreateAcademicYearInput!) {
    createAcademicYear(input: $input) {
      label
    }
  }
`;

const YEAR = {
  label: '2026-27',
  startDate: '2026-04-01',
  endDate: '2027-03-31',
  termStructure: [],
};
/** Another label, and dates that overlap `YEAR` by a month. */
const OVERLAPPING = { ...YEAR, label: '2027-28', startDate: '2027-03-01', endDate: '2028-02-28' };
const SHARING_ONE_DAY = { ...OVERLAPPING, startDate: '2027-03-31', endDate: '2028-03-30' };
const NEXT = { ...OVERLAPPING, startDate: '2027-04-01', endDate: '2028-03-31' };

describe('academic year overlap (integration)', () => {
  let result: IntegrationAppResult;
  /** Holds `YEAR` in another institute, so a leak across institutes would refuse every create. */
  let neighbour: TestInstitute;

  const create = (inst: TestInstitute, input: typeof YEAR) =>
    gqlRequest<{ createAcademicYear: { label: string } }>(result.httpServer, {
      query: CREATE,
      variables: { input },
      token: createInstituteToken({
        sub: inst.userId,
        tenantId: inst.tenantId,
        membershipId: inst.membershipId,
        roleId: inst.roleId,
      }),
    });

  const labelsOf = (inst: TestInstitute) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .select({ label: academicYears.label })
        .from(academicYears)
        .where(eq(academicYears.tenantId, inst.tenantId))
        .orderBy(academicYears.label);
      return rows.map((row) => row.label);
    });

  const instituteOfType = async (type: InstituteType) => {
    const inst = await createTestInstitute(result.db);
    await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx.update(institutes).set({ type }).where(eq(institutes.id, inst.tenantId)),
    );
    return inst;
  };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    neighbour = await instituteOfType(InstituteType.SCHOOL);
    expect((await create(neighbour, YEAR)).errors).toBeUndefined();
  });

  afterAll(async () => {
    await result?.close();
  });

  it.each([InstituteType.SCHOOL, InstituteType.LIBRARY])(
    'should refuse overlapping dates in an institute of type %s and write nothing',
    async (type) => {
      const inst = await instituteOfType(type);
      expect((await create(inst, YEAR)).errors).toBeUndefined();

      const res = await create(inst, OVERLAPPING);

      expect(res.errors?.[0]?.extensions?.code).toBe('ACADEMIC_YEAR_OVERLAP');
      expect(await labelsOf(inst)).toEqual([YEAR.label]);
    },
  );

  it('should refuse a year that starts on the last day of another, and accept the day after', async () => {
    const inst = await instituteOfType(InstituteType.SCHOOL);
    expect((await create(inst, YEAR)).errors).toBeUndefined();

    const shared = await create(inst, SHARING_ONE_DAY);
    expect(shared.errors?.[0]?.extensions?.code).toBe('ACADEMIC_YEAR_OVERLAP');

    expect((await create(inst, NEXT)).errors).toBeUndefined();
    expect(await labelsOf(inst)).toEqual([YEAR.label, NEXT.label]);
  });

  it('should accept overlapping dates in a coaching institute', async () => {
    const inst = await instituteOfType(InstituteType.COACHING);
    expect((await create(inst, YEAR)).errors).toBeUndefined();

    const res = await create(inst, OVERLAPPING);

    expect(res.errors).toBeUndefined();
    expect(await labelsOf(inst)).toEqual([YEAR.label, OVERLAPPING.label]);
  });
});
