/** `InstituteModel.resellerName` and `groupName` are for the platform; null for anybody else. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { GroupType } from '@roviq/common-types';
import {
  instituteGroups,
  institutes,
  mkAdminCtx,
  resellers,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';

const ORIGIN = 'test:admin-institute-field';

describe('InstituteModel.resellerName and groupName (integration)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let institute: TestInstitute;
  let resellerName: string;
  const groupName = 'Field Trust';

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(app.db);
    institute = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    resellerName = await withAdmin(app.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [group] = await tx
        .insert(instituteGroups)
        .values({
          name: groupName,
          code: `field-${randomUUID()}`,
          type: GroupType.TRUST,
          resellerId: reseller.resellerId,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: instituteGroups.id });
      assert(group);
      await tx
        .update(institutes)
        .set({ groupId: group.id })
        .where(eq(institutes.id, institute.tenantId));
      const [row] = await tx
        .select({ name: resellers.name })
        .from(resellers)
        .where(eq(resellers.id, reseller.resellerId));
      assert(row);
      return row.name;
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  const read = async (operation: string, token: string) => {
    const res = await gqlRequest<{ institute: Record<string, unknown> }>(app.httpServer, {
      query: `query { institute: ${operation} { id resellerName groupName } }`,
      token,
    });
    expect(res.errors).toBeUndefined();
    return res.data?.institute;
  };

  it('the platform reads both', async () => {
    const token = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });

    expect(await read(`adminGetInstitute(id: "${institute.tenantId}")`, token)).toEqual({
      id: institute.tenantId,
      resellerName,
      groupName,
    });
  });

  it('an institute admin reads null', async () => {
    const token = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });

    expect(await read('myInstitute', token)).toEqual({
      id: institute.tenantId,
      resellerName: null,
      groupName: null,
    });
  });

  it('a reseller reads null', async () => {
    const token = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });

    expect(await read(`resellerGetInstitute(id: "${institute.tenantId}")`, token)).toEqual({
      id: institute.tenantId,
      resellerName: null,
      groupName: null,
    });
  });
});
