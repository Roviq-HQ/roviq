/**
 * #698: the counts that summarise institutes leave a test institute (`institutes.is_demo`: the
 * sandbox, the demo institute) out: `adminInstituteStatistics`, `resellerInstituteStatistics` and
 * a reseller's `instituteCount` in the admin portal. The institute lists still show it.
 */
import { randomUUID } from 'node:crypto';
import { institutes, mkAdminCtx, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import {
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../app/app.module.ts';

const ORIGIN = 'test:institute-counts-test-institute';

const ADMIN_STATISTICS = /* GraphQL */ `
  query {
    adminInstituteStatistics {
      byReseller {
        resellerId
        count
      }
    }
  }
`;
const RESELLER_STATISTICS = /* GraphQL */ `
  query {
    resellerInstituteStatistics {
      totalInstitutes
      byStatus {
        key
        count
      }
    }
  }
`;
const RESELLER = /* GraphQL */ `
  query ($id: ID!) {
    adminGetReseller(id: $id) {
      instituteCount
    }
  }
`;
const RESELLER_INSTITUTES = /* GraphQL */ `
  query {
    resellerListInstitutes {
      totalCount
    }
  }
`;

describe('institute counts leave test institutes out (#698)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let platformToken: string;
  let resellerToken: string;

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(result.db);
    await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    const test = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .update(institutes)
        .set({ isDemo: true, updatedBy: SYSTEM_USER_ID })
        .where(eq(institutes.id, test.tenantId)),
    );
    platformToken = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    resellerToken = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
  });

  afterAll(async () => {
    await result?.close();
  });

  it('should count only the real institute in the platform statistics', async () => {
    const res = await gqlRequest<{
      adminInstituteStatistics: { byReseller: { resellerId: string; count: number }[] };
    }>(result.httpServer, { query: ADMIN_STATISTICS, token: platformToken });

    expect(res.errors).toBeUndefined();
    expect(
      res.data?.adminInstituteStatistics.byReseller.filter(
        (row) => row.resellerId === reseller.resellerId,
      ),
    ).toEqual([{ resellerId: reseller.resellerId, count: 1 }]);
  });

  it("should count only the real institute in the reseller's own statistics", async () => {
    const res = await gqlRequest<{
      resellerInstituteStatistics: {
        totalInstitutes: number;
        byStatus: { key: string; count: number }[];
      };
    }>(result.httpServer, { query: RESELLER_STATISTICS, token: resellerToken });

    expect(res.errors).toBeUndefined();
    expect(res.data?.resellerInstituteStatistics.totalInstitutes).toBe(1);
    expect(
      res.data?.resellerInstituteStatistics.byStatus.reduce((sum, row) => sum + row.count, 0),
    ).toBe(1);
  });

  it("should count only the real institute in the reseller's institute count", async () => {
    const res = await gqlRequest<{ adminGetReseller: { instituteCount: number } }>(
      result.httpServer,
      { query: RESELLER, variables: { id: reseller.resellerId }, token: platformToken },
    );

    expect(res.errors).toBeUndefined();
    expect(res.data?.adminGetReseller.instituteCount).toBe(1);
  });

  it('should still list the test institute', async () => {
    const res = await gqlRequest<{ resellerListInstitutes: { totalCount: number } }>(
      result.httpServer,
      { query: RESELLER_INSTITUTES, token: resellerToken },
    );

    expect(res.errors).toBeUndefined();
    expect(res.data?.resellerListInstitutes.totalCount).toBe(2);
  });
});
