import { Inject, Injectable } from '@nestjs/common';
import {
  auditLogs,
  authEvents,
  DRIZZLE_DB,
  type DrizzleDB,
  impersonationSessions,
  institutes,
  mkAdminCtx,
  mkInstituteCtx,
  mkResellerCtx,
  resellersLive,
  users,
  withAdmin,
  withReseller,
  withTenant,
} from '@roviq/database';
import { and, count, desc, eq, gte, inArray, isNotNull, lte, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  cursorTimestamp,
  decodeCreatedAtCursor,
  withCreatedAtCursor,
} from '../../common/pagination/relay-pagination.model.ts';
import { AuditQueryRepository, type AuthEventRow } from './audit-query.repository.ts';
import type { AuditLogQueryResult, AuditLogRow, FindAuditLogsParams } from './types.ts';

/**
 * Builds the conditions of an audit-log query: what the filter selects, and where the page
 * starts, which the total leaves out. `needsSessionJoin` signals when impersonation_sessions
 * must be joined (only the impersonatorScope filter reads a column off that table).
 */
function buildAuditConditions(
  instituteId: string | undefined,
  filter: FindAuditLogsParams['filter'],
  after: string | undefined,
): { filterClause: SQL | undefined; pageClause: SQL | undefined; needsSessionJoin: boolean } {
  const conditions: SQL[] = [];

  // Defense-in-depth: explicit institute filter alongside RLS (skip for platform admins)
  // Its own rows, plus platform and reseller actions that were about this institute.
  if (instituteId) {
    const visible = or(
      eq(auditLogs.tenantId, instituteId),
      eq(auditLogs.subjectTenantId, instituteId),
    );
    if (visible) conditions.push(visible);
  }

  let pageClause: SQL | undefined;
  if (after) {
    const { createdAt, id } = decodeCreatedAtCursor(after);
    pageClause = sql`(${auditLogs.createdAt}, ${auditLogs.id}) < (${createdAt}::timestamptz, ${id}::uuid)`;
  }

  if (filter?.resellerId) {
    const resellerId = filter.resellerId;
    const resellerActivity = or(
      eq(auditLogs.resellerId, resellerId),
      and(
        eq(auditLogs.scope, 'institute'),
        inArray(
          auditLogs.tenantId,
          sql`(SELECT id FROM ${institutes} WHERE ${institutes.resellerId} = ${resellerId})`,
        ),
      ),
      and(eq(auditLogs.scope, 'platform'), eq(auditLogs.entityId, resellerId)),
    );
    if (resellerActivity) conditions.push(resellerActivity);
  }
  if (filter?.entityType) conditions.push(eq(auditLogs.entityType, filter.entityType));
  if (filter?.entityId) conditions.push(eq(auditLogs.entityId, filter.entityId));
  if (filter?.userId) conditions.push(eq(auditLogs.userId, filter.userId));
  if (filter?.actionTypes?.length) {
    conditions.push(inArray(auditLogs.actionType, filter.actionTypes));
  }
  if (filter?.correlationId) conditions.push(eq(auditLogs.correlationId, filter.correlationId));
  if (filter?.dateRange) {
    conditions.push(gte(auditLogs.createdAt, filter.dateRange.from));
    conditions.push(lte(auditLogs.createdAt, filter.dateRange.to));
  }
  if (filter?.syntheticOrigin) {
    conditions.push(eq(auditLogs.syntheticOrigin, filter.syntheticOrigin));
  }
  if (filter?.scopes?.length) conditions.push(inArray(auditLogs.scope, filter.scopes));
  if (filter?.impersonatedOnly) conditions.push(isNotNull(auditLogs.impersonationSessionId));
  if (filter?.impersonationSessionId) {
    conditions.push(eq(auditLogs.impersonationSessionId, filter.impersonationSessionId));
  }

  // impersonatorScope lives on impersonation_sessions, so this filter needs the session join.
  const impersonatorScopes = filter?.impersonatorScope;
  if (impersonatorScopes?.length) {
    conditions.push(inArray(impersonationSessions.impersonatorScope, impersonatorScopes));
  }

  return {
    filterClause: and(...conditions),
    pageClause,
    needsSessionJoin: !!impersonatorScopes?.length,
  };
}

@Injectable()
export class AuditQueryDrizzleRepository extends AuditQueryRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findAuditLogs(params: FindAuditLogsParams): Promise<AuditLogQueryResult> {
    const { tenantId, resellerId, instituteId, filter, first, after } = params;

    // Scope-aware DB wrapper: institute → withTenant, reseller → withReseller, platform → withAdmin
    const runInContext = (fn: (tx: DrizzleDB) => Promise<AuditLogQueryResult>) => {
      if (tenantId)
        return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:audit-query'), fn);
      if (resellerId)
        return withReseller(this.db, mkResellerCtx(resellerId, 'repository:audit-query'), fn);
      return withAdmin(this.db, mkAdminCtx('repository:audit-query'), fn);
    };

    return runInContext(async (tx) => {
      const { filterClause, pageClause, needsSessionJoin } = buildAuditConditions(
        tenantId ?? instituteId,
        filter,
        after,
      );

      // A reseller reads who did what and when in its institutes. What was changed, the request
      // data and where the person sat are an institute's own: only an entry of the reseller's
      // own scope carries them. The values are left out in SQL, so they never reach this process.
      const forReseller = tenantId === undefined && resellerId !== undefined;
      const detail = {
        changes: forReseller
          ? sql<unknown>`CASE WHEN ${auditLogs.scope} = 'reseller' THEN ${auditLogs.changes} END`
          : sql<unknown>`${auditLogs.changes}`,
        metadata: forReseller
          ? sql<unknown>`CASE WHEN ${auditLogs.scope} = 'reseller' THEN ${auditLogs.metadata} END`
          : sql<unknown>`${auditLogs.metadata}`,
        ipAddress: forReseller
          ? sql<
              string | null
            >`CASE WHEN ${auditLogs.scope} = 'reseller' THEN ${auditLogs.ipAddress} END`
          : sql<string | null>`${auditLogs.ipAddress}`,
        userAgent: forReseller
          ? sql<
              string | null
            >`CASE WHEN ${auditLogs.scope} = 'reseller' THEN ${auditLogs.userAgent} END`
          : sql<string | null>`${auditLogs.userAgent}`,
      };

      // Aliases for actor and user JOINs (both reference the users table)
      const actor = alias(users, 'actor'); // allow-base-read: an entry keeps the name of a removed user
      const userAlias = alias(users, 'u'); // allow-base-read: see above

      // Fetch first+1 to determine hasNextPage, with actor/user/institute names via LEFT JOIN
      let dataQuery = tx
        .select({
          id: auditLogs.id,
          scope: auditLogs.scope,
          tenantId: auditLogs.tenantId,
          resellerId: auditLogs.resellerId,
          userId: auditLogs.userId,
          actorId: auditLogs.actorId,
          impersonatorId: auditLogs.impersonatorId,
          impersonationSessionId: auditLogs.impersonationSessionId,
          action: auditLogs.action,
          actionType: auditLogs.actionType,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          changes: detail.changes,
          metadata: detail.metadata,
          correlationId: auditLogs.correlationId,
          ipAddress: detail.ipAddress,
          userAgent: detail.userAgent,
          source: auditLogs.source,
          syntheticOrigin: auditLogs.syntheticOrigin,
          createdAt: auditLogs.createdAt,
          createdAtText: cursorTimestamp(auditLogs.createdAt),
          actorName: actor.username,
          userName: userAlias.username,
          tenantName: institutes.name,
          resellerName: resellersLive.name,
          resellerTier: resellersLive.tier,
        })
        .from(auditLogs)
        .leftJoin(actor, eq(actor.id, auditLogs.actorId))
        .leftJoin(userAlias, eq(userAlias.id, auditLogs.userId))
        .leftJoin(institutes, eq(institutes.id, auditLogs.tenantId)) // allow-base-read: history rows keep the institute name after it is deleted
        .leftJoin(resellersLive, eq(resellersLive.id, auditLogs.resellerId))
        .$dynamic();

      let countQuery = tx.select({ total: count() }).from(auditLogs).$dynamic();

      // impersonation_sessions is one-to-one on impersonation_session_id, so the LEFT JOIN
      // neither duplicates rows nor changes counts — added only when the scope filter needs it.
      if (needsSessionJoin) {
        const sessionJoin = eq(impersonationSessions.id, auditLogs.impersonationSessionId);
        dataQuery = dataQuery.leftJoin(impersonationSessions, sessionJoin);
        countQuery = countQuery.leftJoin(impersonationSessions, sessionJoin);
      }

      const [dataRows, countRows] = await Promise.all([
        dataQuery
          .where(and(filterClause, pageClause))
          .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
          .limit(first + 1),
        countQuery.where(filterClause),
      ]);

      const hasNextPage = dataRows.length > first;
      const rows = dataRows.slice(0, first);
      const totalCount = countRows[0]?.total ?? 0;

      const edges = rows.map(withCreatedAtCursor).map(({ cursor, ...row }) => ({
        cursor,
        node: this.mapRow(row, tenantId !== undefined && row.scope !== 'institute'),
      }));

      return {
        edges,
        totalCount,
        pageInfo: {
          hasNextPage,
          hasPreviousPage: !!after,
          endCursor: edges.length > 0 ? edges[edges.length - 1].cursor : null,
          startCursor: edges.length > 0 ? edges[0].cursor : null,
        },
      };
    });
  }

  async findAuthEvents(tenantId: string | undefined, first: number): Promise<AuthEventRow[]> {
    const runInContext = tenantId
      ? (fn: (tx: DrizzleDB) => Promise<AuthEventRow[]>) =>
          withTenant(this.db, mkInstituteCtx(tenantId, 'repository:audit-query'), fn)
      : (fn: (tx: DrizzleDB) => Promise<AuthEventRow[]>) =>
          withAdmin(this.db, mkAdminCtx('repository:audit-query'), fn);

    return runInContext(async (tx) => {
      const conditions: SQL[] = [];
      if (tenantId) {
        conditions.push(eq(authEvents.tenantId, tenantId));
      }

      const rows = await tx
        .select()
        .from(authEvents)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(authEvents.createdAt))
        .limit(first);

      return rows.map((row) => ({
        id: row.id,
        userId: row.userId,
        eventType: row.eventType,
        portal: row.portal,
        scope: row.scope,
        tenantId: row.tenantId,
        resellerId: row.resellerId,
        membershipId: row.membershipId,
        authMethod: row.authMethod,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        failureReason: row.failureReason,
        metadata: row.metadata as Record<string, unknown> | null,
        createdAt: row.createdAt,
      }));
    });
  }

  /** `outsider`: a platform or reseller row shown to the institute it was about. */
  private mapRow(
    row: {
      id: string;
      scope: string;
      tenantId: string | null;
      resellerId: string | null;
      userId: string;
      actorId: string;
      impersonatorId: string | null;
      impersonationSessionId: string | null;
      action: string;
      actionType: string;
      entityType: string;
      entityId: string | null;
      changes: unknown;
      metadata: unknown;
      correlationId: string;
      ipAddress: string | null;
      userAgent: string | null;
      source: string;
      syntheticOrigin: string | null;
      createdAt: Date;
      actorName: string | null;
      userName: string | null;
      tenantName: Record<string, string> | null;
      resellerName: string | null;
      resellerTier: string | null;
    },
    outsider: boolean,
  ): AuditLogRow {
    return {
      id: row.id,
      scope: row.scope,
      tenantId: row.tenantId,
      resellerId: row.resellerId,
      userId: row.userId,
      actorId: row.actorId,
      impersonatorId: outsider ? null : row.impersonatorId,
      impersonationSessionId: outsider ? null : row.impersonationSessionId,
      action: row.action,
      actionType: row.actionType,
      entityType: row.entityType,
      entityId: row.entityId,
      changes: row.changes as Record<string, unknown> | null,
      metadata: outsider
        ? outsiderMetadata(row.metadata)
        : (row.metadata as Record<string, unknown> | null),
      correlationId: row.correlationId,
      // The institute sees who acted, what was done and the stated reason; not where the
      // staff member sat, nor the raw arguments and error text of a platform request.
      ipAddress: outsider ? null : row.ipAddress,
      userAgent: outsider ? null : row.userAgent,
      source: row.source,
      syntheticOrigin: row.syntheticOrigin,
      createdAt: row.createdAt,
      actorName: row.actorName ?? null,
      userName: row.userName ?? null,
      tenantName: row.tenantName ?? null,
      resellerName: row.resellerName ?? null,
      resellerTier: row.resellerTier ?? null,
    };
  }
}

/** Of a platform or reseller row's metadata, an institute gets the stated reason and no more. */
function outsiderMetadata(metadata: unknown): Record<string, unknown> | null {
  if (typeof metadata !== 'object' || metadata === null) return null;
  const input = (metadata as { input?: unknown }).input;
  if (typeof input !== 'object' || input === null) return null;
  const reason = (input as { reason?: unknown }).reason;
  return typeof reason === 'string' ? { reason } : null;
}
