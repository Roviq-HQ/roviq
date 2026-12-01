/**
 * ROV-191: the reseller's institute list. Pages follow the order of the list, and every filter
 * stays inside the reseller's own institutes.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ErrorCode, GroupType } from '@roviq/common-types';
import {
  type DrizzleDB,
  type InstituteAddress,
  instituteGroups,
  institutes,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  withAdmin,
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
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests';
import { AppModule } from '../../../app/app.module';

const ORIGIN = 'test:reseller-institute-list';

const LIST = /* GraphQL */ `
  query ($filter: ResellerInstituteFilterInput) {
    resellerListInstitutes(filter: $filter) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          group {
            name
          }
        }
      }
    }
  }
`;
const GET_GROUP = /* GraphQL */ `
  query ($id: ID!) {
    resellerGetInstituteGroup(id: $id) {
      id
      name
      instituteCount
    }
  }
`;
const GROUPS = /* GraphQL */ `
  query ($filter: ResellerInstituteGroupFilterInput) {
    resellerListInstituteGroups(filter: $filter) {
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
  edges: { node: { id: string; group: { name: string } | null } }[];
}

describe('resellerListInstitutes (integration)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let other: TestReseller;
  let token: string;
  const foreignIds: string[] = [];

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => foreignIds,
    specFile: __filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);

  const set = (id: string, values: Partial<typeof institutes.$inferInsert>) =>
    asAdmin((tx) => tx.update(institutes).set(values).where(eq(institutes.id, id)));

  const send = (filter: Record<string, unknown>) =>
    request<{ resellerListInstitutes: Connection }>({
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

  const newGroup = async (name: string, resellerId: string | null) => {
    const [group] = await asAdmin((tx) =>
      tx
        .insert(instituteGroups)
        .values({
          name,
          code: `list-${randomUUID()}`,
          type: GroupType.TRUST,
          resellerId,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: instituteGroups.id }),
    );
    assert(group);
    return group.id;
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

  describe('filters', () => {
    let filtered: TestReseller;
    let jaipur: TestInstitute;
    let lucknow: TestInstitute;
    let plain: TestInstitute;
    let ownGroup: string;
    let platformGroup: string;
    let foreignGroup: string;
    let before: string;

    const address = (state: string, district: string): InstituteAddress => ({
      line1: '1 Station Road',
      city: district,
      district,
      state,
      postalCode: '302001',
      country: 'IN',
    });

    beforeAll(async () => {
      filtered = await createTestReseller(app.db);
      before = token;
      token = createResellerToken({
        sub: filtered.userId,
        resellerId: filtered.resellerId,
        membershipId: filtered.membershipId,
        roleId: filtered.roleId,
      });
      const own = { resellerId: filtered.resellerId };
      jaipur = await createTestInstitute(app.db, own);
      lucknow = await createTestInstitute(app.db, own);
      plain = await createTestInstitute(app.db, own);
      const elsewhere = await createTestInstitute(app.db, { resellerId: other.resellerId });
      ownGroup = await newGroup('Sunrise Trust', filtered.resellerId);
      platformGroup = await newGroup('Platform Chain', null);
      foreignGroup = await newGroup('Other Trust', other.resellerId);
      foreignIds.push(foreignGroup);
      await set(jaipur.tenantId, { groupId: ownGroup, address: address('RAJASTHAN', 'Jaipur') });
      await set(lucknow.tenantId, {
        groupId: platformGroup,
        // As the address form of the institute stores it.
        address: address('Uttar Pradesh', 'Lucknow'),
      });
      // The same group and address at another reseller never shows.
      await set(elsewhere.tenantId, {
        groupId: platformGroup,
        address: address('RAJASTHAN', 'Jaipur'),
      });
      foreignIds.push(elsewhere.tenantId);
    });

    afterAll(() => {
      token = before;
    });

    it('a group, its own or one of the platform, with its name on the row', async () => {
      const inOwn = await list({ groupId: ownGroup });
      expect(ids(inOwn)).toEqual([jaipur.tenantId]);
      expect(inOwn.edges[0]?.node.group).toEqual({ name: 'Sunrise Trust' });

      expect(ids(await list({ groupId: platformGroup }))).toEqual([lucknow.tenantId]);
    });

    it("another reseller's group lists nothing, as a group that does not exist", async () => {
      expect(await list({ groupId: foreignGroup })).toMatchObject({ totalCount: 0, edges: [] });
    });

    it('no group', async () => {
      expect(ids(await list({ ungrouped: true }))).toEqual([plain.tenantId]);
    });

    it('a state, stored as its key or as its name', async () => {
      expect(ids(await list({ state: 'RAJASTHAN' }))).toEqual([jaipur.tenantId]);
      expect(ids(await list({ state: 'UTTAR_PRADESH' }))).toEqual([lucknow.tenantId]);
      expect(ids(await list({ state: 'KERALA' }))).toEqual([]);
    });

    it('a part of the district, with no wildcard of its own', async () => {
      expect(ids(await list({ district: ' jaip' }))).toEqual([jaipur.tenantId]);
      expect(ids(await list({ district: '%' }))).toEqual([]);
      expect(ids(await list({ state: 'UTTAR_PRADESH', district: 'Jaipur' }))).toEqual([]);
    });

    it('the group of a row is hidden from a role that may not read groups', async () => {
      const role = await asAdmin((tx) =>
        tx
          .insert(roles)
          .values({
            name: { en: `Lister ${randomUUID()}` },
            scope: 'reseller',
            resellerId: filtered.resellerId,
            abilities: [{ action: 'read', subject: 'Institute' }],
            createdBy: SYSTEM_USER_ID,
            updatedBy: SYSTEM_USER_ID,
          })
          .returning({ id: roles.id }),
      );
      const res = await request<{ resellerListInstitutes: Connection }>({
        query: LIST,
        variables: { filter: { groupId: ownGroup } },
        token: createResellerToken({
          sub: filtered.userId,
          resellerId: filtered.resellerId,
          membershipId: filtered.membershipId,
          roleId: role[0]?.id ?? '',
        }),
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.resellerListInstitutes.edges[0]?.node).toMatchObject({
        id: jaipur.tenantId,
        group: null,
      });
    });

    it('one group: an own and a platform one, counting only own institutes', async () => {
      for (const [id, name] of [
        [ownGroup, 'Sunrise Trust'],
        [platformGroup, 'Platform Chain'],
      ]) {
        const res = await request({ query: GET_GROUP, variables: { id }, token });
        expect(res.data).toEqual({ resellerGetInstituteGroup: { id, name, instituteCount: 1 } });
      }
    });

    it("another reseller's group is not found", async () => {
      const res = await request({ query: GET_GROUP, variables: { id: foreignGroup }, token });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.INSTITUTE_GROUP_NOT_FOUND);
      expect(res.data).toBeNull();
    });

    it('the group list names every group it can see, or only those it owns', async () => {
      const groups = async (filter: Record<string, unknown>) => {
        const res = await request<{
          resellerListInstituteGroups: { edges: { node: { id: string } }[] };
        }>({ query: GROUPS, variables: { filter }, token });
        expect(res.errors).toBeUndefined();
        return res.data?.resellerListInstituteGroups.edges.map(({ node }) => node.id);
      };

      expect(await groups({})).toEqual([ownGroup, platformGroup]);
      expect(await groups({ ownedOnly: true })).toEqual([ownGroup]);
      expect(await groups({ search: 'chain' })).toEqual([platformGroup]);
      expect(await groups({ search: '%' })).toEqual([]);
    });
  });
});
