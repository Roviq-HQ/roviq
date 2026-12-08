/** adminListInstituteGroups page by page: oldest first, each group once, the same total throughout. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createIntegrationApp,
  createPlatformToken,
  type GqlResponse,
  gqlRequest,
  type IntegrationAppResult,
} from '@roviq/testing/integration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';

const CREATE = `mutation ($input: CreateInstituteGroupInput!) {
  adminCreateInstituteGroup(input: $input) { id }
}`;
const LIST = `query ($filter: InstituteGroupFilterInput) {
  adminListInstituteGroups(filter: $filter) {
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

describe('adminListInstituteGroups pages (integration)', () => {
  let app: IntegrationAppResult;
  const token = createPlatformToken({
    sub: SEED_IDS.USER_ADMIN,
    membershipId: randomUUID(),
    roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
  });
  const tag = `paging-${randomUUID().slice(0, 8)}`;
  const created: string[] = [];

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    for (const n of [1, 2, 3]) {
      const res = await gqlRequest<{ adminCreateInstituteGroup: { id: string } }>(app.httpServer, {
        query: CREATE,
        variables: { input: { name: `Trust ${n} ${tag}`, code: `${tag}-${n}`, type: 'TRUST' } },
        token,
      });
      expect(res.errors).toBeUndefined();
      created.push(res.data?.adminCreateInstituteGroup.id as string);
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns every group once, oldest first, with the same total on every page', async () => {
    const pages: Connection[] = [];
    let after: string | null = null;
    do {
      const res: GqlResponse<{ adminListInstituteGroups: Connection }> = await gqlRequest<{
        adminListInstituteGroups: Connection;
      }>(app.httpServer, {
        query: LIST,
        variables: { filter: { search: tag, first: 2, ...(after ? { after } : {}) } },
        token,
      });
      expect(res.errors).toBeUndefined();
      const page = res.data?.adminListInstituteGroups;
      assert(page);
      pages.push(page);
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after && pages.length < 4);

    expect(pages.flatMap((page) => page.edges.map((edge) => edge.node.id))).toEqual(created);
    expect(pages.map((page) => page.totalCount)).toEqual([3, 3]);
    expect(pages.map((page) => page.pageInfo.hasNextPage)).toEqual([true, false]);
  });
});
