/** A status change is written only from the status that was read. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { institutes, mkAdminCtx, withAdmin } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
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
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';
import { InstituteRepository } from '../../../institute/management/repositories/institute.repository.ts';

const ORIGIN = 'test:institute-status-change';
type Status = 'PENDING_APPROVAL' | 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' | 'REJECTED';

describe('institute status change (integration)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let platform: string;

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(app.db);
    platform = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  const setStatus = (id: string, status: Status) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .update(institutes)
        // A suspended fixture is the reseller's, so the reseller may lift it.
        .set({
          status,
          setupStatus: 'COMPLETED',
          suspensionSource: status === 'SUSPENDED' ? 'RESELLER' : null,
        })
        .where(eq(institutes.id, id)),
    );

  const statusOf = (id: string) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select({ status: institutes.status })
        .from(institutes)
        .where(eq(institutes.id, id));
      assert(row);
      return row.status;
    });

  const run = (mutation: string, id: string) =>
    gqlRequest(app.httpServer, {
      query: `mutation ($id: ID!) { ${mutation}(id: $id) { id status } }`,
      variables: { id },
      token: mutation.startsWith('admin')
        ? platform
        : createResellerToken({
            sub: reseller.userId,
            resellerId: reseller.resellerId,
            membershipId: reseller.membershipId,
            roleId: reseller.roleId,
          }),
    });

  type Write = 'updateStatus' | 'suspend' | 'liftSuspension';
  const OPERATIONS: [string, Status, Status, Status, Write][] = [
    // operation, read, set meanwhile, written by the operation, repository method that writes
    ['adminApproveInstitute', 'PENDING_APPROVAL', 'REJECTED', 'PENDING', 'updateStatus'],
    ['adminActivateInstitute', 'PENDING', 'REJECTED', 'ACTIVE', 'updateStatus'],
    ['adminDeactivateInstitute', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'updateStatus'],
    ['adminSuspendInstitute', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'suspend'],
    ['resellerSuspendInstitute', 'ACTIVE', 'INACTIVE', 'SUSPENDED', 'suspend'],
    ['resellerReactivateInstitute', 'SUSPENDED', 'INACTIVE', 'ACTIVE', 'liftSuspension'],
  ];

  it.each(OPERATIONS)(
    '%s writes nothing over a status set meanwhile',
    async (name, read, other, _to, method) => {
      const { tenantId: id } = await createTestInstitute(app.db, {
        resellerId: reseller.resellerId,
      });
      await setStatus(id, read);
      const repo = app.app.get(InstituteRepository, { strict: false });
      const write = vi.spyOn(repo, method);
      // The second call goes through the spy to the real method, against the changed row.
      write.mockImplementationOnce(async (...args: unknown[]) => {
        await setStatus(id, other);
        return Reflect.apply(repo[method], repo, args);
      });
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

      const res = await run(name, id);

      expect(res.errors?.[0]?.extensions?.code).toBe('CONCURRENT_MODIFICATION');
      expect(write).toHaveBeenCalledTimes(2);
      expect(await statusOf(id)).toBe(other);
      expect(emit).not.toHaveBeenCalled();
    },
  );

  it.each(OPERATIONS)('%s is refused from a status it does not start from', async (name) => {
    const { tenantId: id } = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    await setStatus(id, 'REJECTED');
    const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

    const res = await run(name, id);

    expect(res.errors?.[0]?.extensions?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await statusOf(id)).toBe('REJECTED');
    expect(emit).not.toHaveBeenCalled();
  });

  it.each(OPERATIONS)('%s changes the status it starts from', async (name, read, _other, to) => {
    const { tenantId: id } = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    await setStatus(id, read);
    expect((await run(name, id)).errors).toBeUndefined();
    expect(await statusOf(id)).toBe(to);
  });
});
