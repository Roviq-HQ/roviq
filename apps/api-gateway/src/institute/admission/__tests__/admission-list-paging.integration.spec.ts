/**
 * The enquiry and application lists page by page in their own order: every row once, the same
 * total on every page, rows with equal sort values across a page boundary, and a cursor of
 * another list refused.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  academicYears,
  admissionApplications,
  enquiries,
  mkAdminCtx,
  SYSTEM_USER_ID,
  standards,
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
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import {
  encodeCursor,
  encodeDateCursor,
  encodeOffsetCursor,
} from '../../../common/pagination/relay-pagination.model.ts';

interface Connection {
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  edges: { node: { id: string } }[];
}

const listQuery = (operation: 'listEnquiries' | 'listApplications', input: string) =>
  `query ($filter: ${input}) {
    ${operation}(filter: $filter) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { node { id } }
    }
  }`;

const LISTS = {
  listEnquiries: listQuery('listEnquiries', 'EnquiryFilterInput'),
  listApplications: listQuery('listApplications', 'ApplicationFilterInput'),
};

describe('admission lists, page by page (integration)', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let token: string;
  /** Each list's rows in the order the list must return them. */
  const expected: Record<keyof typeof LISTS, string[]> = {
    listEnquiries: [],
    listApplications: [],
  };

  const list = (operation: keyof typeof LISTS, filter: Record<string, unknown>) =>
    gqlRequest<Record<string, Connection>>(result.httpServer, {
      query: LISTS[operation],
      variables: { filter },
      token,
    });

  const pageThrough = async (operation: keyof typeof LISTS, first: number) => {
    const pages: Connection[] = [];
    let after: string | null = null;
    do {
      const res = await list(operation, { first, ...(after ? { after } : {}) });
      expect(res.errors).toBeUndefined();
      const page = res.data?.[operation];
      assert(page);
      pages.push(page);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after && pages.length < 10);
    return pages;
  };

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    inst = await createTestInstitute(result.db);
    token = createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

    await withAdmin(result.db, mkAdminCtx('test:admission-list-paging'), async (tx) => {
      // Follow-up dates run against id order; two share a date, two have none.
      const enquiryIds = (
        await tx
          .insert(enquiries)
          .values(
            Array.from({ length: 6 }, (_, n) => ({
              tenantId: inst.tenantId,
              studentName: `Paging ${n}`,
              classRequested: 'Class 1',
              parentName: 'Parent',
              parentPhone: '9876500011',
              createdBy: SYSTEM_USER_ID,
              updatedBy: SYSTEM_USER_ID,
            })),
          )
          .returning({ id: enquiries.id })
      )
        .map((row) => row.id)
        .sort();
      const [e1, e2, e3, e4, e5, e6] = enquiryIds;
      const followUps: [string, string | null][] = [
        [e1, null],
        [e2, '2026-05-10'],
        [e3, null],
        [e4, '2026-05-10'],
        [e5, '2026-05-12'],
        [e6, '2026-01-02'],
      ];
      for (const [id, followUpDate] of followUps) {
        await tx.update(enquiries).set({ followUpDate }).where(eq(enquiries.id, id));
      }
      expected.listEnquiries = [e6, e2, e4, e5, e1, e3];

      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId: inst.tenantId,
          label: '2025-26',
          startDate: '2025-04-01',
          endDate: '2026-03-31',
          isActive: false,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId: inst.tenantId,
          academicYearId: year.id,
          name: { en: 'Class 1' },
          numericOrder: 1,
          level: 'PRIMARY',
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: standards.id });
      // Created in one millisecond against id order; two at the same instant.
      const applicationIds = (
        await tx
          .insert(admissionApplications)
          .values(
            Array.from({ length: 5 }, (_, n) => ({
              tenantId: inst.tenantId,
              academicYearId: year.id,
              standardId: standard.id,
              formData: { studentName: `Paging ${n}` },
              isRteApplication: false,
              createdBy: inst.userId,
              updatedBy: inst.userId,
            })),
          )
          .returning({ id: admissionApplications.id })
      )
        .map((row) => row.id)
        .sort();
      const [a1, a2, a3, a4, a5] = applicationIds;
      const micros: [string, number][] = [
        [a1, 900],
        [a2, 300],
        [a3, 300],
        [a4, 500],
        [a5, 100],
      ];
      for (const [id, us] of micros) {
        await tx
          .update(admissionApplications)
          .set({
            createdAt: sql`'2026-03-01T10:00:00.123Z'::timestamptz + ${us}::int * interval '1 microsecond'`,
          })
          .where(eq(admissionApplications.id, id));
      }
      expected.listApplications = [a5, a2, a3, a4, a1];
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  it.each(['listEnquiries', 'listApplications'] as const)(
    '%s returns every row once, in order, with the same total on every page',
    async (operation) => {
      const pages = await pageThrough(operation, 2);
      const total = expected[operation].length;

      expect(pages.flatMap((page) => page.edges.map((edge) => edge.node.id))).toEqual(
        expected[operation],
      );
      expect(pages.map((page) => page.totalCount)).toEqual(pages.map(() => total));
      expect(pages.at(-1)?.pageInfo.hasNextPage).toBe(false);
      expect(pages.slice(0, -1).every((page) => page.pageInfo.hasNextPage)).toBe(true);
    },
  );

  it.each(['listEnquiries', 'listApplications'] as const)(
    '%s ends on a full last page without an empty page after it',
    async (operation) => {
      const pages = await pageThrough(operation, expected[operation].length);
      expect(pages).toHaveLength(1);
      expect(pages[0]?.pageInfo.hasNextPage).toBe(false);
    },
  );

  const foreignCursors = (): [string, string][] => [
    ['not base64 JSON', 'not-a-cursor'],
    ['an id-only cursor', encodeCursor({ id: randomUUID() })],
    ['a student list cursor', encodeOffsetCursor(randomUUID(), 3)],
  ];

  it.each(foreignCursors())('listEnquiries refuses %s', async (_, after) => {
    const res = await list('listEnquiries', { first: 2, after });
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ...foreignCursors(),
    ['an enquiry cursor', encodeDateCursor('2026-05-10', randomUUID())],
  ])('listApplications refuses %s', async (_, after) => {
    const res = await list('listApplications', { first: 2, after });
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
  });

  it('listEnquiries refuses a cursor with a date that does not exist', async () => {
    const res = await list('listEnquiries', {
      first: 2,
      after: encodeDateCursor('2026-02-30', randomUUID()),
    });
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
  });
});
