/**
 * ROV-191: the reseller's institute list. Pages follow the order of the list, and every filter
 * stays inside the reseller's own institutes.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type DrizzleDB, institutes, mkAdminCtx, withAdmin } from '@roviq/database';
import {
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../../app/app.module';

const ORIGIN = 'test:reseller-institute-list';

const LIST = /* GraphQL */ `
  query ($filter: InstituteFilterInput) {
    resellerListInstitutes(filter: $filter) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
        }
      }
    }
  }
`;

interface Connection {
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  edges: { node: { id: string } }[];
}

describe('resellerListInstitutes (integration)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let other: TestReseller;
  let token: string;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const set = (id: string, values: Partial<typeof institutes.$inferInsert>) =>
    asAdmin((tx) => tx.update(institutes).set(values).where(eq(institutes.id, id)));

  const send = (filter: Record<string, unknown>) =>
    gqlRequest<{ resellerListInstitutes: Connection }>(app.httpServer, {
      query: LIST,
      variables: { filter },
      token,
    });

  const list = async (filter: Record<string, unknown>) => {
    const res = await send(filter);
    expect(res.errors).toBeUndefined();
    assert(res.data);
    return res.data.resellerListInstitutes;
  };

  const ids = (page: Connection) => page.edges.map(({ node }) => node.id);

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(app.db);
    other = await createTestReseller(app.db);
    token = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('pages', () => {
    let oldestLast: string[];

    beforeAll(async () => {
      const created = [];
      for (let index = 0; index < 3; index += 1) {
        created.push(await createTestInstitute(app.db, { resellerId: reseller.resellerId }));
      }
      await createTestInstitute(app.db, { resellerId: other.resellerId });
      // The id order and the creation order disagree, as for an imported row.
      const dates = ['2020-03-01', '2020-02-01', '2020-01-01'];
      for (const [index, { tenantId }] of created.entries()) {
        await set(tenantId, { createdAt: new Date(dates[index] ?? '') });
      }
      oldestLast = created.map(({ tenantId }) => tenantId).reverse();
    });

    it('follow the creation order, repeat no row and keep the total', async () => {
      const first = await list({ first: 2 });
      const second = await list({ first: 2, after: first.pageInfo.endCursor });

      expect([...ids(first), ...ids(second)]).toEqual(oldestLast);
      expect([first.totalCount, second.totalCount]).toEqual([3, 3]);
      expect([first.pageInfo.hasNextPage, second.pageInfo.hasNextPage]).toEqual([true, false]);
    });

    it("a cursor of another reseller's institute, or of none, gives an empty page", async () => {
      const foreign = await createTestInstitute(app.db, { resellerId: other.resellerId });

      for (const id of [foreign.tenantId, randomUUID()]) {
        const after = Buffer.from(JSON.stringify({ id })).toString('base64url');
        expect(ids(await list({ first: 2, after }))).toEqual([]);
      }
    });

    it('a cursor that is none is refused', async () => {
      const res = await send({ after: 'not-a-cursor' });

      expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
    });
  });
});
