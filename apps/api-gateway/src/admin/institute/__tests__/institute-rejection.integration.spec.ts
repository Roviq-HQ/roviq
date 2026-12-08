/** Rejecting an institute request keeps the reason, and who may read it. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { institutes, mkAdminCtx, mkResellerCtx, withAdmin } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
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
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';
import { InstituteAccessGuard } from '../../../auth/middleware/institute-access.guard.ts';
import { InstituteRepository } from '../../../institute/management/repositories/institute.repository.ts';
import { InstituteDetailsRepository } from '../../../institute/management/repositories/institute-details.repository.ts';

const ORIGIN = 'test:institute-rejection';
const REASON = 'The affiliation certificate is not readable';

type Status = 'PENDING_APPROVAL' | 'PENDING' | 'ACTIVE';
interface Rejection {
  id: string;
  status: string;
  rejection: { reason: string; rejectedAt: string } | null;
}

describe('institute rejection (integration)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let otherReseller: TestReseller;
  let institute: TestInstitute;

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(app.db);
    otherReseller = await createTestReseller(app.db);
  });

  beforeEach(async () => {
    institute = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
    await setStatus('PENDING_APPROVAL');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  const setStatus = (status: Status) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
      tx.update(institutes).set({ status }).where(eq(institutes.id, institute.tenantId)),
    );

  const stored = () =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select({
          status: institutes.status,
          reason: institutes.rejectionReason,
          at: institutes.rejectedAt,
          by: institutes.rejectedBy,
        })
        .from(institutes)
        .where(eq(institutes.id, institute.tenantId));
      assert(row);
      return row;
    });

  const platformToken = (roleId: string = SEED_IDS.ROLE_PLATFORM_ADMIN) =>
    createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId,
    });

  const resellerToken = (of: TestReseller) =>
    createResellerToken({
      sub: of.userId,
      resellerId: of.resellerId,
      membershipId: of.membershipId,
      roleId: of.roleId,
    });

  const instituteToken = (of: TestInstitute) =>
    createInstituteToken({
      sub: of.userId,
      tenantId: of.tenantId,
      membershipId: of.membershipId,
      roleId: of.roleId,
    });

  const reject = (reason: string, token = platformToken(), id = institute.tenantId) =>
    gqlRequest<{ adminRejectInstitute: Rejection }>(app.httpServer, {
      query: `mutation ($id: ID!, $reason: String!) {
        adminRejectInstitute(id: $id, reason: $reason) {
          id status rejection { reason rejectedAt }
        }
      }`,
      variables: { id, reason },
      token,
    });

  const readAs = (of: TestReseller, id = institute.tenantId) =>
    gqlRequest<{ resellerGetInstitute: Rejection }>(app.httpServer, {
      query: `query ($id: ID!) {
        resellerGetInstitute(id: $id) { id status rejection { reason rejectedAt } }
      }`,
      variables: { id },
      token: resellerToken(of),
    });

  it.each(['PENDING_APPROVAL', 'PENDING'] as const)(
    'keeps reason, time and person (%s)',
    async (status) => {
      await setStatus(status);
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');
      const before = Date.now();

      const res = await reject(`  ${REASON}  `);

      expect(res.errors).toBeUndefined();
      expect(res.data?.adminRejectInstitute).toMatchObject({
        status: 'REJECTED',
        rejection: { reason: REASON },
      });
      const row = await stored();
      expect(row).toMatchObject({ status: 'REJECTED', reason: REASON, by: SEED_IDS.USER_ADMIN });
      assert(row.at);
      expect(Math.abs(row.at.getTime() - before)).toBeLessThan(60_000);
      const payload = (pattern: string) => emit.mock.calls.find(([name]) => name === pattern)?.[1];
      expect(payload('INSTITUTE.rejected')).toEqual({
        instituteId: institute.tenantId,
        tenantId: institute.tenantId,
        previousStatus: status,
        reason: REASON,
        scope: 'platform',
      });
      expect(payload('INSTITUTE.status_changed')).toMatchObject({ newStatus: 'REJECTED' });
      expect(JSON.stringify(payload('INSTITUTE.status_changed'))).not.toContain(REASON);
    },
  );

  it.each([
    ['empty', ''],
    ['only spaces', ' '.repeat(40)],
    ['too short', 'Too short'],
    ['too long', 'x'.repeat(501)],
  ])('refuses a reason that is %s and changes nothing', async (_name, reason) => {
    const emit = vi.spyOn(app.app.get(EventBusService), 'emit');
    const res = await reject(reason);
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
    expect(await stored()).toEqual({
      status: 'PENDING_APPROVAL',
      reason: null,
      at: null,
      by: null,
    });
    expect(emit).not.toHaveBeenCalled();
  });

  it('refuses an active institute and one rejected before', async () => {
    await setStatus('ACTIVE');
    const active = await reject(REASON);
    expect(active.errors?.[0]?.extensions?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await stored()).toMatchObject({ status: 'ACTIVE', reason: null });

    await setStatus('PENDING');
    await reject(REASON);
    const again = await reject('A different reason this time');
    expect(again.errors?.[0]?.extensions?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await stored()).toMatchObject({ reason: REASON });
  });

  it('writes nothing when the status is no longer the one that was read', async () => {
    await setStatus('PENDING');
    const repo = app.app.get(InstituteRepository, { strict: false });
    const write = vi.spyOn(repo, 'reject');
    write.mockImplementationOnce(async (id, from, reason) => {
      // Another admin activates it between the read and this write.
      await setStatus('ACTIVE');
      return repo.reject(id, from, reason);
    });
    const res = await reject(REASON);
    expect(res.errors?.[0]?.extensions?.code).toBe('CONCURRENT_MODIFICATION');
    expect(write).toHaveBeenCalledTimes(2);
    expect(await stored()).toEqual({ status: 'ACTIVE', reason: null, at: null, by: null });
  });

  it('refuses approval of a rejected institute and keeps the reason', async () => {
    await reject(REASON);
    const res = await gqlRequest(app.httpServer, {
      query: `mutation ($id: ID!) { adminApproveInstitute(id: $id) { id } }`,
      variables: { id: institute.tenantId },
      token: platformToken(),
    });
    expect(res.errors?.[0]?.extensions?.code).toBe('INVALID_STATE_TRANSITION');
    expect(await stored()).toMatchObject({ status: 'REJECTED', reason: REASON });
  });

  it('refuses a platform role without the right, a reseller and an institute admin', async () => {
    const tokens = [
      platformToken(SEED_IDS.ROLE_PLATFORM_SUPPORT),
      resellerToken(reseller),
      instituteToken(await createTestInstitute(app.db, { resellerId: reseller.resellerId })),
    ];
    for (const token of tokens) {
      const res = await reject(REASON, token);
      expect(res.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    }
    expect((await stored()).status).toBe('PENDING_APPROVAL');
  });

  it('shows the reason to the reseller of the institute, in the list too', async () => {
    await reject(REASON);
    const res = await readAs(reseller);
    expect(res.errors).toBeUndefined();
    expect(res.data?.resellerGetInstitute.rejection).toMatchObject({ reason: REASON });

    const list = await gqlRequest<{
      resellerListInstitutes: { edges: { node: Rejection }[] };
    }>(app.httpServer, {
      query: `query { resellerListInstitutes(filter: { first: 50 }) {
        edges { node { id status rejection { reason rejectedAt } } } } }`,
      token: resellerToken(reseller),
    });
    const nodes = list.data?.resellerListInstitutes.edges.map(({ node }) => node) ?? [];
    expect(nodes.find(({ id }) => id === institute.tenantId)?.rejection?.reason).toBe(REASON);
    for (const { status, rejection } of nodes)
      expect(rejection !== null).toBe(status === 'REJECTED');
  });

  it('answers another reseller as for an unknown institute', async () => {
    await reject(REASON);
    const foreign = await readAs(otherReseller);
    const unknownId = randomUUID();
    const unknown = await readAs(otherReseller, unknownId);
    const shape = (res: typeof foreign) =>
      JSON.stringify([
        res.data,
        res.errors?.map(({ message, extensions }) => [message, extensions?.code]),
      ])
        .replaceAll(institute.tenantId, '<id>')
        .replaceAll(unknownId, '<id>');
    expect(foreign.errors?.[0]?.extensions?.code).toBe('INSTITUTE_NOT_FOUND');
    expect(shape(foreign)).toBe(shape(unknown));
  });

  it('reads no row of another reseller, whatever ids it is given', async () => {
    await reject(REASON);
    const details = app.app.get(InstituteDetailsRepository, { strict: false });
    const read = (of: TestReseller) =>
      details.findRejectionsForReseller(mkResellerCtx(of.resellerId, ORIGIN), [institute.tenantId]);
    expect(await read(otherReseller)).toEqual([]);
    expect(await read(reseller)).toHaveLength(1);
  });

  it('follows the institute to its new reseller', async () => {
    await reject(REASON);
    await withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .update(institutes)
        .set({ resellerId: otherReseller.resellerId })
        .where(eq(institutes.id, institute.tenantId)),
    );
    expect((await readAs(reseller)).errors?.[0]?.extensions?.code).toBe('INSTITUTE_NOT_FOUND');
    expect((await readAs(otherReseller)).data?.resellerGetInstitute.rejection?.reason).toBe(REASON);
  });

  it('is null for the institute itself', async () => {
    await withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .update(institutes)
        .set({
          status: 'REJECTED',
          rejectionReason: REASON,
          rejectedAt: new Date(),
          rejectedBy: SEED_IDS.USER_ADMIN,
        })
        .where(eq(institutes.id, institute.tenantId)),
    );
    // A rejected institute has no session: one is let in to reach the field.
    vi.spyOn(InstituteAccessGuard.prototype, 'canActivate').mockResolvedValue(true);
    const res = await gqlRequest<{ myInstitute: Rejection }>(app.httpServer, {
      query: `query { myInstitute { id status rejection { reason } } }`,
      token: instituteToken(institute),
    });
    expect(res.errors).toBeUndefined();
    expect(res.data?.myInstitute).toMatchObject({ status: 'REJECTED', rejection: null });
  });

  it('is null for an institute that was not rejected', async () => {
    const res = await readAs(reseller);
    expect(res.errors).toBeUndefined();
    expect(res.data?.resellerGetInstitute).toMatchObject({
      status: 'PENDING_APPROVAL',
      rejection: null,
    });
  });
});
