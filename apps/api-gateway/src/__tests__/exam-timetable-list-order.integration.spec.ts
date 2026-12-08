/**
 * The exam and timetable lists are paged by page number on created_at, newest first. Rows made
 * in one transaction share created_at, so id breaks the tie: every row on exactly one page.
 */
import { randomUUID } from 'node:crypto';
import {
  academicYears,
  exams,
  mkAdminCtx,
  SYSTEM_USER_ID,
  timetables,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app/app.module.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const ROWS = 5;
const WEEKDAYS: NonNullable<(typeof timetables.$inferInsert)['workingDays']> = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
];

const QUERIES = {
  examsList: `query ($year: ID!, $page: Int, $perPage: Int) {
    examsList(academicYearId: $year, page: $page, perPage: $perPage) { total docs { id } }
  }`,
  timetables: `query ($year: ID, $page: Int, $perPage: Int) {
    timetables(academicYearId: $year, page: $page, perPage: $perPage) { total docs { id } }
  }`,
} as const;

describe('exam and timetable pages (integration)', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let yearId: string;
  /** Each list's ids newest first: all share created_at, so the larger id comes first. */
  const expected: Record<keyof typeof QUERIES, string[]> = { examsList: [], timetables: [] };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    inst = await createTestInstitute(result.db);
    const tag = randomUUID().slice(0, 8);
    await withAdmin(result.db, mkAdminCtx('test:exam-timetable-list-order'), async (tx) => {
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId: inst.tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: false,
          ...BY,
        })
        .returning({ id: academicYears.id });
      yearId = year.id;
      // One statement, one transaction: every row gets the same created_at.
      const examRows = await tx
        .insert(exams)
        .values(
          Array.from({ length: ROWS }, (_, n) => ({
            tenantId: inst.tenantId,
            academicYearId: year.id,
            name: { en: `Unit test ${n} ${tag}` },
            ...BY,
          })),
        )
        .returning({ id: exams.id });
      const timetableRows = await tx
        .insert(timetables)
        .values(
          Array.from({ length: ROWS }, (_, n) => ({
            tenantId: inst.tenantId,
            academicYearId: year.id,
            name: { en: `Draft ${n} ${tag}` },
            effectiveFrom: '2026-04-01',
            effectiveTo: '2027-03-31',
            workingDays: WEEKDAYS,
            dayStartTime: '08:00',
            defaultPeriodDurationMins: 40,
            ...BY,
          })),
        )
        .returning({ id: timetables.id });
      expected.examsList = examRows
        .map((row) => row.id)
        .sort()
        .reverse();
      expected.timetables = timetableRows
        .map((row) => row.id)
        .sort()
        .reverse();
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  it.each(Object.keys(QUERIES) as (keyof typeof QUERIES)[])(
    '%s returns every row once across pages, larger id first at a shared time',
    async (operation) => {
      const token = createInstituteToken({
        sub: inst.userId,
        tenantId: inst.tenantId,
        membershipId: inst.membershipId,
        roleId: inst.roleId,
      });
      const seen: string[] = [];
      const totals: number[] = [];
      for (const page of [1, 2, 3]) {
        const res = await gqlRequest<Record<string, { total: number; docs: { id: string }[] }>>(
          result.httpServer,
          {
            query: QUERIES[operation],
            variables: { year: yearId, page, perPage: 2 },
            token,
          },
        );
        expect(res.errors).toBeUndefined();
        seen.push(...(res.data?.[operation].docs.map((doc) => doc.id) ?? []));
        totals.push(res.data?.[operation].total ?? -1);
      }

      expect(seen).toEqual(expected[operation]);
      expect(totals).toEqual([ROWS, ROWS, ROWS]);
    },
  );
});
