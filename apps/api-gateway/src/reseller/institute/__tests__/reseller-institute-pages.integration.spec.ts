/**
 * ROV-191: the pages of the institute and group lists. Together they hold every row once, in the
 * order of the list, also when the last row of a page is deleted or moves to another reseller.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ErrorCode, GroupType } from '@roviq/common-types';
import {
  type DrizzleDB,
  instituteGroups,
  institutes,
  mkAdminCtx,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import {
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:reseller-institute-pages';
const PAGE_FIELDS = 'totalCount pageInfo { hasNextPage endCursor } edges { node { id } }';

interface Page {
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  edges: { node: { id: string } }[];
}

const LISTS = {
  institutes: {
    field: 'resellerListInstitutes',
    query: `query ($filter: ResellerInstituteFilterInput) {
      resellerListInstitutes(filter: $filter) { ${PAGE_FIELDS} }
    }`,
  },
  groups: {
    field: 'resellerListInstituteGroups',
    query: `query ($filter: ResellerInstituteGroupFilterInput) {
      resellerListInstituteGroups(filter: $filter) { ${PAGE_FIELDS} }
    }`,
  },
} as const;
type List = keyof typeof LISTS;

const cursorOf = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('pages of the reseller lists (integration)', () => {
  let app: IntegrationAppResult;
  let own: TestReseller;
  let other: TestReseller;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const tokenOf = (reseller: TestReseller) =>
    createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });

  const send = (list: List, filter: Record<string, unknown>, reseller = own) =>
    gqlRequest<Record<string, Page>>(app.httpServer, {
      query: LISTS[list].query,
      variables: { filter },
      token: tokenOf(reseller),
    });

  const read = async (list: List, filter: Record<string, unknown>, reseller = own) => {
    const res = await send(list, filter, reseller);
    expect(res.errors).toBeUndefined();
    const page = res.data?.[LISTS[list].field];
    assert(page);
    return page;
  };

  const ids = (page: Page) => page.edges.map(({ node }) => node.id);

  /** Rows created at the given times, inserted in this order. */
  const add = async (list: List, reseller: TestReseller, createdAt: string[]) => {
    const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
    const key = randomUUID();
    const added: string[] = [];
    for (const [index, at] of createdAt.entries()) {
      const shared = {
        ...by,
        resellerId: reseller.resellerId,
        createdAt: sql`${at}::timestamptz`,
      };
      const [row] = await asAdmin((tx) =>
        list === 'institutes'
          ? tx
              .insert(institutes)
              .values({ ...shared, name: { en: `Page ${index}` }, slug: `page-${key}-${index}` })
              .returning({ id: institutes.id })
          : tx
              .insert(instituteGroups)
              .values({
                ...shared,
                name: `Page ${index}`,
                code: `page-${key}-${index}`,
                type: GroupType.TRUST,
              })
              .returning({ id: instituteGroups.id }),
      );
      assert(row);
      added.push(row.id);
    }
    return added;
  };

  const remove = (list: List, id: string) =>
    asAdmin((tx) => {
      const deleted = { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID };
      return list === 'institutes'
        ? tx.update(institutes).set(deleted).where(eq(institutes.id, id))
        : tx.update(instituteGroups).set(deleted).where(eq(instituteGroups.id, id));
    });

  const giveAway = (list: List, id: string) =>
    asAdmin((tx) => {
      const values = { resellerId: other.resellerId };
      return list === 'institutes'
        ? tx.update(institutes).set(values).where(eq(institutes.id, id))
        : tx.update(instituteGroups).set(values).where(eq(instituteGroups.id, id));
    });

  const day = (n: number) => `2020-01-${String(n).padStart(2, '0')}T00:00:00Z`;

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    own = await createTestReseller(app.db);
    other = await createTestReseller(app.db);
  });

  describe.each(['institutes', 'groups'] as const)('%s', (list) => {
    it('follow the creation order, repeat no row and keep the total', async () => {
      // The id order and the creation order disagree, as for an imported row.
      const added = await add(list, own, [day(3), day(2), day(1)]);
      await add(list, other, [day(1), day(2)]);

      const first = await read(list, { first: 2 });
      const second = await read(list, { first: 2, after: first.pageInfo.endCursor });

      expect([ids(first), ids(second)]).toEqual([[added[2], added[1]], [added[0]]]);
      expect([first.totalCount, second.totalCount]).toEqual([3, 3]);
      expect([first.pageInfo.hasNextPage, second.pageInfo.hasNextPage]).toEqual([true, false]);
    });

    it.each([
      ['in the same microsecond', ['10.000001', '10.000001', '10.000001']],
      ['in the same millisecond', ['10.000003', '10.000002', '10.000001']],
    ])('hold each row created %s once', async (_name, seconds) => {
      const added = await add(
        list,
        own,
        seconds.map((second) => `2020-01-01T00:00:${second}Z`),
      );

      const seen: string[] = [];
      let after: string | null = null;
      for (let page = 0; page < added.length; page += 1) {
        const result: Page = await read(list, { first: 1, ...(after && { after }) });
        seen.push(...ids(result));
        after = result.pageInfo.endCursor;
      }

      expect(seen).toEqual(seconds[0] === seconds[2] ? [...added].sort() : [...added].reverse());
    });

    it.each([
      ['is deleted', remove],
      ['moves to another reseller', giveAway],
    ])('go on when the last row of a page %s', async (_name, change) => {
      const added = await add(
        list,
        own,
        Array.from({ length: 24 }, (_, index) => day(index + 1)),
      );
      const first = await read(list, {});
      expect(ids(first)).toEqual(added.slice(0, 20));

      await change(list, added[19] ?? '');
      const second = await read(list, { after: first.pageInfo.endCursor });

      expect(ids(second)).toEqual(added.slice(20));
      expect(second.totalCount).toBe(23);
    });

    it("a cursor of another reseller's list gives own rows only", async () => {
      const added = await add(list, own, [day(1), day(5)]);
      await add(list, other, [day(2), day(6)]);
      const foreign = await read(list, { first: 1 }, other);

      expect(ids(await read(list, { after: foreign.pageInfo.endCursor }))).toEqual([added[1]]);
    });

    const id = randomUUID();
    const createdAt = '2020-01-01T00:00:00.000000Z';
    it.each([
      ['text that is no cursor', 'not-a-cursor'],
      ['an id alone', cursorOf({ id })],
      ['a day that does not exist', cursorOf({ createdAt: '2020-02-30T00:00:00.000000Z', id })],
      ['a month that does not exist', cursorOf({ createdAt: '2020-13-01T00:00:00.000000Z', id })],
      ['the year 0', cursorOf({ createdAt: '0000-01-01T00:00:00.000000Z', id })],
      ['no time', cursorOf({ createdAt: 'infinity', id })],
      ['an id that is none', cursorOf({ createdAt, id: '-'.repeat(36) })],
      ['an id of another length', cursorOf({ createdAt, id: 'abc' })],
      ['more than a cursor holds', cursorOf({ createdAt, id, x: 1 })],
    ])('refuse %s as a cursor', async (_name, after) => {
      const res = await send(list, { after });

      expect(res.errors?.map(({ extensions }) => extensions?.code)).toEqual([
        ErrorCode.VALIDATION_FAILED,
      ]);
    });
  });

  it("the platform's institute list goes on when the last row of a page is deleted", async () => {
    const added = await add('institutes', own, [day(1), day(2), day(3)]);
    const platform = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    const page = async (after?: string | null) => {
      const res = await gqlRequest<{ adminListInstitutes: Page }>(app.httpServer, {
        query: `query ($filter: AdminListInstitutesFilterInput) {
          adminListInstitutes(filter: $filter) { ${PAGE_FIELDS} }
        }`,
        variables: { filter: { resellerId: own.resellerId, first: 2, ...(after && { after }) } },
        token: platform,
      });
      expect(res.errors).toBeUndefined();
      assert(res.data);
      return res.data.adminListInstitutes;
    };

    const first = await page();
    await remove('institutes', added[1] ?? '');

    expect(ids(await page(first.pageInfo.endCursor))).toEqual([added[2]]);
  });
});
