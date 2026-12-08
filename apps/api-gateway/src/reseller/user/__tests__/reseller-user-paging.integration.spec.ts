/**
 * The reseller's user list page by page: oldest first on (created_at, id), every user once, the
 * same total on every page, and a cursor of another shape refused.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkAdminCtx, users, withAdmin } from '@roviq/database';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  cleanupTestTeacher,
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import { encodeCursor } from '../../../common/pagination/relay-pagination.model.ts';

const LIST = `query ($filter: ResellerListUsersFilterInput) {
  resellerListUsers(filter: $filter) {
    totalCount
    pageInfo { hasNextPage endCursor }
    edges { node { id } }
  }
}`;

interface Connection {
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  edges: { node: { id: string } }[];
}

describe('resellerListUsers pages (integration)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let institute: TestInstitute;
  const teachers: TestTeacher[] = [];
  /** The institute's users in list order. */
  let expected: string[];

  const token = () =>
    createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
  const list = (filter: Record<string, unknown>) =>
    gqlRequest<{ resellerListUsers: Connection }>(result.httpServer, {
      query: LIST,
      variables: { filter: { instituteId: institute.tenantId, ...filter } },
      token: token(),
    });

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(result.db);
    institute = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    for (let n = 0; n < 4; n++)
      teachers.push(await createTestTeacher(result.db, institute.tenantId));

    // Times run against id order, two users share one instant and all fall in one millisecond.
    const [a, b, c, d, e] = [institute.userId, ...teachers.map((t) => t.userId)].sort();
    const micros: [string, number][] = [
      [e, 100],
      [d, 300],
      [c, 300],
      [b, 500],
      [a, 900],
    ];
    await withAdmin(result.db, mkAdminCtx('test:reseller-user-paging'), async (tx) => {
      for (const [id, us] of micros) {
        await tx
          .update(users)
          .set({
            createdAt: sql`'2026-03-01T10:00:00.123Z'::timestamptz + ${us}::int * interval '1 microsecond'`,
          })
          .where(eq(users.id, id));
      }
    });
    expected = [e, c, d, b, a];
  });

  afterAll(async () => {
    for (const teacher of teachers) await cleanupTestTeacher(result.db, teacher);
    if (institute) await cleanupTestInstitute(result.db, institute);
    if (reseller) await cleanupTestReseller(result.db, reseller);
    await result?.close();
  });

  it('returns every user once, oldest first, with the same total on every page', async () => {
    const pages: Connection[] = [];
    let after: string | null = null;
    do {
      const res = await list({ first: 2, ...(after ? { after } : {}) });
      expect(res.errors).toBeUndefined();
      const page = res.data?.resellerListUsers;
      assert(page);
      pages.push(page);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after && pages.length < 5);

    expect(pages.flatMap((page) => page.edges.map((edge) => edge.node.id))).toEqual(expected);
    expect(pages.map((page) => page.totalCount)).toEqual([5, 5, 5]);
    expect(pages.map((page) => page.pageInfo.hasNextPage)).toEqual([true, true, false]);
  });

  it.each([
    ['not base64 JSON', 'not-a-cursor'],
    ['an id-only cursor', encodeCursor({ id: randomUUID() })],
  ])('refuses %s as a cursor', async (_, after) => {
    const res = await list({ first: 2, after });
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
  });
});
