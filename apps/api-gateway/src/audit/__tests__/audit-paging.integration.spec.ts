/**
 * The audit log read page by page, in each scope: every entry once, newest first, and the same
 * total on every page.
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
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../app/app.module.ts';

interface Connection {
  totalCount: number;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  edges: { node: { id: string } }[];
}

describe('audit log pages (integration)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let institute: TestInstitute;
  const entityId = randomUUID();
  /** Newest first. */
  const rowIds = Array.from({ length: 5 }, () => randomUUID());

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(result.db);
    institute = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    const now = Date.now();
    await withAdmin(result.db, mkAdminCtx('test:audit-paging'), (tx) =>
      tx.insert(auditLogs).values(
        rowIds.map((id, index) => ({
          id,
          scope: 'institute',
          tenantId: institute.tenantId,
          userId: institute.userId,
          actorId: institute.userId,
          action: 'updateStudent',
          actionType: 'UPDATE',
          entityType: 'Student',
          entityId,
          correlationId: randomUUID(),
          source: 'GATEWAY',
          createdAt: new Date(now - index * 1000),
        })),
      ),
    );
  });

  afterAll(async () => {
    await result?.close();
  });

  const tokens = {
    auditLogs: () =>
      createInstituteToken({
        sub: institute.userId,
        tenantId: institute.tenantId,
        membershipId: institute.membershipId,
        roleId: institute.roleId,
      }),
    resellerAuditLogs: () =>
      createResellerToken({
        sub: reseller.userId,
        resellerId: reseller.resellerId,
        membershipId: reseller.membershipId,
        roleId: reseller.roleId,
      }),
    adminAuditLogs: () =>
      createPlatformToken({
        sub: SEED_IDS.USER_ADMIN,
        membershipId: randomUUID(),
        roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
      }),
  };
  const operations = ['auditLogs', 'resellerAuditLogs', 'adminAuditLogs'] as const;

  it.each(operations)(
    '%s returns every entry once and the same total on every page',
    async (operation) => {
      const pages: Connection[] = [];
      let after: string | null = null;
      do {
        const res: { data?: Record<string, Connection> | null; errors?: readonly unknown[] } =
          await gqlRequest<Record<string, Connection>>(result.httpServer, {
            query: `query ($filter: AuditLogFilterInput, $after: String) {
            ${operation}(filter: $filter, first: 2, after: $after) {
              totalCount
              pageInfo { hasNextPage endCursor }
              edges { node { id } }
            }
          }`,
            variables: { filter: { entityId }, after },
            token: tokens[operation](),
          });
        expect(res.errors).toBeUndefined();
        const page = res.data?.[operation];
        assert(page);
        pages.push(page);
        after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
      } while (after && pages.length < 5);

      expect(pages.flatMap((page) => page.edges.map((edge) => edge.node.id))).toEqual(rowIds);
      expect(pages.map((page) => page.totalCount)).toEqual([5, 5, 5]);
    },
  );

  it.each(operations)(
    '%s pages entries written in the same millisecond and at the same instant',
    async (operation) => {
      const sameMsEntity = randomUUID();
      // Ids sorted, so the order on created_at, then id, is not the order of the ids alone.
      const [a, b, c, d] = Array.from({ length: 4 }, () => randomUUID()).sort();
      // This month's partition exists; all four fall in one millisecond of it.
      const at = (micros: number) =>
        sql`date_trunc('second', now()) + ${micros}::int * interval '1 microsecond'`;
      const rows = [
        { id: a, createdAt: at(123900) },
        { id: b, createdAt: at(123100) },
        { id: c, createdAt: at(123500) },
        { id: d, createdAt: at(123500) },
      ];
      await withAdmin(result.db, mkAdminCtx('test:audit-paging'), (tx) =>
        tx.insert(auditLogs).values(
          rows.map(({ id, createdAt }) => ({
            id,
            scope: 'institute',
            tenantId: institute.tenantId,
            userId: institute.userId,
            actorId: institute.userId,
            action: 'updateStudent',
            actionType: 'UPDATE',
            entityType: 'Student',
            entityId: sameMsEntity,
            correlationId: randomUUID(),
            source: 'GATEWAY',
            createdAt,
          })),
        ),
      );

      const seen: string[] = [];
      let after: string | null = null;
      for (let pageNo = 0; pageNo < 6; pageNo++) {
        const res: { data?: Record<string, Connection> | null; errors?: readonly unknown[] } =
          await gqlRequest<Record<string, Connection>>(result.httpServer, {
            query: `query ($filter: AuditLogFilterInput, $after: String) {
            ${operation}(filter: $filter, first: 1, after: $after) {
              totalCount
              pageInfo { hasNextPage endCursor }
              edges { node { id } }
            }
          }`,
            variables: { filter: { entityId: sameMsEntity }, after },
            token: tokens[operation](),
          });
        expect(res.errors).toBeUndefined();
        const page = res.data?.[operation];
        assert(page);
        seen.push(...page.edges.map((edge) => edge.node.id));
        if (!page.pageInfo.hasNextPage) break;
        after = page.pageInfo.endCursor;
      }

      expect(seen).toEqual([a, d, c, b]);
    },
  );

  it('refuses a cursor of another shape', async () => {
    const res = await gqlRequest(result.httpServer, {
      query: `query ($after: String) { auditLogs(first: 1, after: $after) { totalCount } }`,
      variables: { after: Buffer.from(JSON.stringify({ id: randomUUID() })).toString('base64url') },
      token: tokens.auditLogs(),
    });
    expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
  });
});
