/**
 * Without EE there are no plans to sell keys with, so the open-source build has every feature.
 * `ROVIQ_EE` is set before `AppModule` is imported: its configuration is read at import time.
 */
import { vi } from 'vitest';

vi.hoisted(() => {
  process.env.ROVIQ_EE = 'false';
});

import { randomUUID } from 'node:crypto';
import { FEATURE_KEYS } from '@roviq/common-types';
import {
  cleanupTestInstitute,
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app/app.module.ts';

describe('Feature gate with EE off', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let token: string;

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    // No subscription: with EE on this institute would have no paid key.
    inst = await createTestInstitute(result.db);
    token = createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });
  });

  afterAll(async () => {
    if (inst) await cleanupTestInstitute(result.db, inst);
    await result?.close();
  });

  it('should give an institute every catalogue key', async () => {
    const res = await gqlRequest<{ myFeatures: string[] }>(result.httpServer, {
      query: '{ myFeatures }',
      token,
    });

    expect(res.data?.myFeatures).toEqual([...FEATURE_KEYS]);
  });

  it('should let an institute without a subscription use a gated operation', async () => {
    const res = await gqlRequest<{ reportCards: unknown[] }>(result.httpServer, {
      query: 'query ($y: ID!) { reportCards(academicYearId: $y) { id } }',
      variables: { y: randomUUID() },
      token,
    });

    expect(res.errors).toBeUndefined();
    expect(res.data?.reportCards).toEqual([]);
  });
});
