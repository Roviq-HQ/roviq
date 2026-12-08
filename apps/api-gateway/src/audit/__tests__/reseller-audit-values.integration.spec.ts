/**
 * What a reseller reads of an audit entry (ROV-413): who did what and when in its institutes,
 * and the changed values, request data and address only on entries of its own scope.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { auditLogs, mkAdminCtx, withAdmin } from '@roviq/database';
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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../app/app.module.ts';

interface Entry {
  id: string;
  scope: string;
  action: string;
  actionType: string;
  entityType: string;
  entityId: string | null;
  actorId: string;
  createdAt: string;
  changes: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
}

const FIELDS = `id scope action actionType entityType entityId actorId createdAt
  changes metadata ipAddress userAgent`;

const CHANGES = { phone: { old: '+919800000001', new: '+919800000002' } };
const METADATA = { args: { guardianName: 'A guardian of the institute' } };

describe('audit entries read by a reseller (integration)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let institute: TestInstitute;
  const instituteEntry = randomUUID();
  const resellerEntry = randomUUID();
  /** Both entries carry it, so one filter finds exactly the two. */
  const entityId = randomUUID();

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(result.db);
    institute = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    const detail = {
      entityId,
      changes: CHANGES,
      metadata: METADATA,
      ipAddress: '203.0.113.7',
      userAgent: 'Test browser',
      correlationId: randomUUID(),
      source: 'GATEWAY',
    };
    await withAdmin(result.db, mkAdminCtx('test:reseller-audit-values'), (tx) =>
      tx.insert(auditLogs).values([
        {
          ...detail,
          id: instituteEntry,
          scope: 'institute',
          tenantId: institute.tenantId,
          userId: institute.userId,
          actorId: institute.userId,
          action: 'updateGuardian',
          actionType: 'UPDATE',
          entityType: 'Guardian',
        },
        {
          ...detail,
          id: resellerEntry,
          scope: 'reseller',
          resellerId: reseller.resellerId,
          userId: reseller.userId,
          actorId: reseller.userId,
          action: 'suspendInstitute',
          actionType: 'UPDATE',
          entityType: 'Institute',
          correlationId: randomUUID(),
        },
      ]),
    );
  });

  afterAll(async () => {
    await result?.close();
  });

  const read = async (operation: string, token: string) => {
    const res = await gqlRequest<Record<string, { edges: { node: Entry }[] }>>(result.httpServer, {
      query: `query ($filter: AuditLogFilterInput) {
        ${operation}(filter: $filter, first: 10) { edges { node { ${FIELDS} } } }
      }`,
      variables: { filter: { entityId } },
      token,
    });
    expect(res.errors).toBeUndefined();
    const page = res.data?.[operation];
    assert(page);
    return new Map(page.edges.map((edge) => [edge.node.id, edge.node]));
  };

  const resellerToken = () =>
    createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });

  it('shows the reseller who did what and when in its institute, and none of the values', async () => {
    const entry = (await read('resellerAuditLogs', resellerToken())).get(instituteEntry);

    assert(entry);
    expect(entry).toMatchObject({
      scope: 'institute',
      action: 'updateGuardian',
      actionType: 'UPDATE',
      entityType: 'Guardian',
      entityId,
      actorId: institute.userId,
      changes: null,
      metadata: null,
      ipAddress: null,
      userAgent: null,
    });
    expect(entry.createdAt).toBeTruthy();
  });

  it('shows the reseller the values of an entry of its own scope', async () => {
    const entry = (await read('resellerAuditLogs', resellerToken())).get(resellerEntry);

    expect(entry).toMatchObject({
      scope: 'reseller',
      changes: CHANGES,
      metadata: METADATA,
      ipAddress: '203.0.113.7',
      userAgent: 'Test browser',
    });
  });

  it('still shows the institute the values of its own entry', async () => {
    const token = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });

    expect((await read('auditLogs', token)).get(instituteEntry)).toMatchObject({
      changes: CHANGES,
      metadata: METADATA,
      ipAddress: '203.0.113.7',
    });
  });

  it('still shows the platform the values of both entries', async () => {
    const token = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    const entries = await read('adminAuditLogs', token);

    expect(entries.get(instituteEntry)).toMatchObject({ changes: CHANGES, metadata: METADATA });
    expect(entries.get(resellerEntry)).toMatchObject({ changes: CHANGES, metadata: METADATA });
  });
});
