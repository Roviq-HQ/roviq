import { Inject, Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode, type InstituteSuspensionSource } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  escapeLikePattern,
  type InstituteStatus,
  i18nNameSearch,
  instituteAffiliations,
  instituteAffiliationsLive,
  institutes,
  institutesLive,
  mkAdminCtx,
  mkResellerCtx,
  softDelete,
  uniqueViolationConstraint,
  withAdmin,
  withReseller,
} from '@roviq/database';
import { REDIS_CLIENT } from '@roviq/redis';
import { getRequestContext } from '@roviq/request-context';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { recordInstituteAccess } from '../../../auth/institute-access-cache.ts';
import {
  cursorTimestamp,
  decodeCreatedAtCursor,
  withCreatedAtCursor,
} from '../../../common/pagination/relay-pagination.model.ts';
import { InstituteRepository } from './institute.repository.ts';
import { instituteColumns, instituteLiveColumns } from './institute-columns.ts';
import type {
  CreateInstituteData,
  DeletedInstituteRecord,
  InstituteListRecord,
  InstituteRecord,
  InstituteSearchParams,
  InstituteStatistics,
  ResellerInstituteSearchParams,
  UpdateInstituteOwnershipData,
} from './types.ts';

// ── Helper functions to reduce cognitive complexity of search() ──

function buildStatusCondition(
  statuses: InstituteSearchParams['statuses'],
  status: InstituteSearchParams['status'],
): SQL | null {
  if (statuses && statuses.length > 0) {
    return inArray(
      institutesLive.status,
      statuses as ('ACTIVE' | 'PENDING' | 'INACTIVE' | 'SUSPENDED' | 'REJECTED')[],
    );
  }
  if (status) {
    return eq(
      institutesLive.status,
      status as 'ACTIVE' | 'PENDING' | 'INACTIVE' | 'SUSPENDED' | 'REJECTED',
    );
  }
  return null;
}

function buildSearchCondition(search: string | undefined): SQL | null {
  if (!search?.trim()) return null;
  return (
    or(
      i18nNameSearch(institutesLive.name, search),
      ilike(institutesLive.code, `%${escapeLikePattern(search.trim())}%`),
    ) ?? null
  );
}

// The address holds a state as its key or as its English name ("Uttar Pradesh").
const addressStateKey = sql`upper(replace(${institutesLive.address}->>'state', ' ', '_'))`;

// The lists are sorted by creation time, then id. A cursor holds both, so it stays good when its
// row is deleted or moves to another reseller.
const LIST_ORDER = [asc(institutesLive.createdAt), asc(institutesLive.id)];
const listColumns = {
  ...instituteLiveColumns,
  createdAtText: cursorTimestamp(institutesLive.createdAt),
};

function afterCursor(after: string | undefined): SQL | undefined {
  if (!after) return undefined;
  const { createdAt, id } = decodeCreatedAtCursor(after);
  return sql`(${institutesLive.createdAt}, ${institutesLive.id}) > (${createdAt}::timestamptz, ${id}::uuid)`;
}

// SECURITY: the platform's and the reseller's institute queries. Most run as admin (no RLS):
// reseller scope must use the *ByReseller methods or prove ownership first (ROV-290). An
// institute's own row is read and written by OwnInstituteRepository, under its own role.
/** A test institute (`is_demo`: the sandbox, the demo institute) is no customer to count. */
const REAL_INSTITUTES = eq(institutesLive.isDemo, false);

@Injectable()
export class InstituteDrizzleRepository extends InstituteRepository {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleDB,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {
    super();
  }

  async search(
    params: InstituteSearchParams,
  ): Promise<{ records: InstituteListRecord[]; total: number }> {
    const {
      search,
      status,
      statuses,
      type,
      resellerId,
      groupId,
      state,
      district,
      affiliationBoard,
      createdAfter,
      createdBefore,
      first = 20,
      after,
    } = params;

    return withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const conditions: SQL[] = [];

      const statusCond = buildStatusCondition(statuses, status);
      if (statusCond) conditions.push(statusCond);

      if (type) conditions.push(eq(institutesLive.type, type as 'SCHOOL' | 'COACHING' | 'LIBRARY'));
      if (resellerId) conditions.push(eq(institutesLive.resellerId, resellerId));
      if (groupId) conditions.push(eq(institutesLive.groupId, groupId));

      if (state) {
        conditions.push(sql`LOWER(${institutesLive.address}->>'state') = LOWER(${state})`);
      }
      if (district) {
        conditions.push(sql`LOWER(${institutesLive.address}->>'district') = LOWER(${district})`);
      }
      if (createdAfter) {
        conditions.push(sql`${institutesLive.createdAt} >= ${createdAfter.toISOString()}`);
      }
      if (createdBefore) {
        conditions.push(sql`${institutesLive.createdAt} <= ${createdBefore.toISOString()}`);
      }
      if (affiliationBoard) {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM ${instituteAffiliationsLive}
               WHERE ${instituteAffiliationsLive.tenantId} = ${institutesLive.id}
               AND LOWER(${instituteAffiliationsLive.board}) = LOWER(${affiliationBoard}))`,
        );
      }

      const searchCond = buildSearchCondition(search);
      if (searchCond) conditions.push(searchCond);

      const where = and(...conditions);

      const [totalResult, records] = await Promise.all([
        tx.select({ value: count() }).from(institutesLive).where(where),
        tx
          .select(listColumns)
          .from(institutesLive)
          .where(and(where, afterCursor(after)))
          .orderBy(...LIST_ORDER)
          .limit(first),
      ]);

      return {
        records: records.map(withCreatedAtCursor) as InstituteListRecord[],
        total: totalResult[0]?.value ?? 0,
      };
    });
  }

  async searchByName(query: string): Promise<InstituteRecord[]> {
    return (await this.search({ search: query })).records;
  }

  async findById(id: string): Promise<InstituteRecord | null> {
    // `institutes_live` view excludes soft-deleted rows, so a plain id match is
    // sufficient — withAdmin's RLS bypass would otherwise see trashed rows.
    return withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const rows = await tx
        .select(instituteLiveColumns)
        .from(institutesLive)
        .where(eq(institutesLive.id, id));
      return (rows[0] as InstituteRecord | undefined) ?? null;
    });
  }

  async create(data: CreateInstituteData): Promise<InstituteRecord> {
    const { userId } = getRequestContext();

    try {
      return await withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
        const rows = await tx
          .insert(institutes)
          .values({
            name: data.name,
            slug: data.slug,
            code: data.code,
            type: data.type as 'SCHOOL' | 'COACHING' | 'LIBRARY' | undefined,
            structureFramework: data.structureFramework as 'NEP' | 'TRADITIONAL' | undefined,
            contact: data.contact ?? { phones: [], emails: [] },
            address: data.address,
            ...(data.departments && {
              departments: data.departments as (
                | 'PRE_PRIMARY'
                | 'PRIMARY'
                | 'UPPER_PRIMARY'
                | 'SECONDARY'
                | 'SENIOR_SECONDARY'
              )[],
            }),
            ...(data.resellerId && { resellerId: data.resellerId }),
            ...(data.groupId && { groupId: data.groupId }),
            ...(data.isDemo !== undefined && { isDemo: data.isDemo }),
            firstAdminUserId: data.firstAdminUserId,
            status: 'PENDING',
            setupStatus: 'PENDING',
            createdBy: userId,
            updatedBy: userId,
          })
          .returning(instituteColumns);
        const record = rows[0] as InstituteRecord;

        if (data.board) {
          // Status, number and dates stay unset until the institute enters its affiliation details.
          await tx
            .insert(instituteAffiliations)
            .values({
              tenantId: record.id,
              board: data.board,
              createdBy: userId,
              updatedBy: userId,
            })
            .onConflictDoNothing({
              target: [instituteAffiliations.tenantId, instituteAffiliations.board],
              where: sql`${instituteAffiliations.deletedAt} IS NULL`,
            });
        }

        return record;
      });
    } catch (err) {
      // The unique indexes are the only race-free duplicate check; name the field for the caller.
      const constraint = uniqueViolationConstraint(err);
      if (constraint === 'institutes_slug_key') {
        throw new BusinessException(
          ErrorCode.SLUG_DUPLICATE,
          `Slug "${data.slug}" is already taken`,
        );
      }
      if (constraint === 'institutes_code_key') {
        throw new BusinessException(
          ErrorCode.INSTITUTE_CODE_DUPLICATE,
          `Institute code "${data.code}" is already taken`,
        );
      }
      throw err;
    }
  }

  async updateStatus(
    id: string,
    from: InstituteStatus,
    to: Exclude<InstituteStatus, 'SUSPENDED'>,
  ): Promise<InstituteRecord | null> {
    return this.writeStatus(id, eq(institutes.status, from), {
      status: to,
      suspensionSource: null,
    });
  }

  async suspend(
    id: string,
    from: InstituteStatus,
    source: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null> {
    return this.writeStatus(id, eq(institutes.status, from), {
      status: 'SUSPENDED',
      suspensionSource: source,
    });
  }

  async liftSuspension(
    id: string,
    source: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null> {
    return this.writeStatus(
      id,
      and(eq(institutes.status, 'SUSPENDED'), eq(institutes.suspensionSource, source)),
      { status: 'ACTIVE', suspensionSource: null },
    );
  }

  async changeSuspensionSource(
    id: string,
    from: InstituteSuspensionSource,
    to: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null> {
    return this.writeStatus(
      id,
      and(eq(institutes.status, 'SUSPENDED'), eq(institutes.suspensionSource, from)),
      { status: 'SUSPENDED', suspensionSource: to },
    );
  }

  private async writeStatus(
    id: string,
    current: SQL | undefined,
    change: { status: InstituteStatus; suspensionSource: InstituteSuspensionSource | null },
  ): Promise<InstituteRecord | null> {
    const { userId } = getRequestContext();

    const record = await withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const [row] = await tx
        .update(institutes)
        .set({ ...change, updatedBy: userId })
        .where(and(eq(institutes.id, id), current, isNull(institutes.deletedAt)))
        .returning(instituteColumns);
      return row ? (row as InstituteRecord) : null;
    });
    // After the commit: members' open sessions follow the new status on their next request.
    if (record) await recordInstituteAccess(this.redis, id, change.status);
    return record;
  }

  async reject(id: string, from: InstituteStatus, reason: string): Promise<InstituteRecord | null> {
    const { userId } = getRequestContext();

    const record = await withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const [row] = await tx
        .update(institutes)
        .set({
          status: 'REJECTED',
          rejectionReason: reason,
          rejectedAt: sql`now()`,
          rejectedBy: userId,
          updatedBy: userId,
        })
        .where(
          and(eq(institutes.id, id), eq(institutes.status, from), isNull(institutes.deletedAt)),
        )
        .returning(instituteColumns);
      return row ? (row as InstituteRecord) : null;
    });
    if (record) await recordInstituteAccess(this.redis, id, record.status);
    return record;
  }

  async updateOwnership(id: string, data: UpdateInstituteOwnershipData): Promise<InstituteRecord> {
    const { userId } = getRequestContext();

    if (data.resellerId === undefined && data.groupId === undefined) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        'updateOwnership requires at least one of resellerId or groupId',
      );
    }

    return withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const patch: Record<string, unknown> = { updatedBy: userId };
      if (data.resellerId !== undefined) patch.resellerId = data.resellerId;
      if (data.groupId !== undefined) patch.groupId = data.groupId;

      const rows = await tx
        .update(institutes)
        .set(patch)
        .where(and(eq(institutes.id, id), isNull(institutes.deletedAt)))
        .returning(instituteColumns);

      if (rows.length === 0) {
        throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
      }
      return rows[0] as InstituteRecord;
    });
  }

  async findByIdIncludeDeleted(id: string): Promise<InstituteRecord | null> {
    return withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const rows = await tx
        .select(instituteColumns)
        .from(institutes) // allow-base-read: trash/restore admin endpoint must see soft-deleted rows
        .where(eq(institutes.id, id));
      return (rows[0] as InstituteRecord | undefined) ?? null;
    });
  }

  async softDelete(id: string): Promise<void> {
    await withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      await softDelete(tx, institutes, id);
    });
    await recordInstituteAccess(this.redis, id, 'INACTIVE');
  }

  async restore(id: string): Promise<InstituteRecord> {
    const { userId } = getRequestContext();

    const restored = await withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const rows = await tx
        .update(institutes)
        .set({ deletedAt: null, deletedBy: null, updatedBy: userId })
        .where(and(eq(institutes.id, id), isNotNull(institutes.deletedAt)))
        .returning(instituteColumns);

      if (rows.length === 0) {
        throw new BusinessException(
          ErrorCode.INSTITUTE_NOT_FOUND,
          `Institute ${id} not found or not deleted`,
        );
      }
      return rows[0] as InstituteRecord;
    });
    // The delete marked the institute blocked; its members get in again per its own status.
    await recordInstituteAccess(this.redis, id, restored.status);
    return restored;
  }

  listDeleted(): Promise<DeletedInstituteRecord[]> {
    return withAdmin(this.db, mkAdminCtx('repository:institute'), (tx) =>
      tx
        .select({
          id: institutes.id,
          name: institutes.name,
          code: institutes.code,
          slug: institutes.slug,
          status: institutes.status,
          deletedAt: institutes.deletedAt,
        })
        .from(institutes) // allow-base-read: the recycle bin lists soft-deleted institutes
        .where(isNotNull(institutes.deletedAt))
        .orderBy(desc(institutes.deletedAt))
        .limit(200),
    ).then((rows) =>
      rows.flatMap((row) => (row.deletedAt ? [{ ...row, deletedAt: row.deletedAt }] : [])),
    );
  }

  // ── Reseller-scoped methods ──────────────────────────

  async searchByReseller(
    resellerId: string,
    params: ResellerInstituteSearchParams,
  ): Promise<{ records: InstituteListRecord[]; total: number }> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:institute'), async (tx) => {
      const conditions: SQL[] = [];

      const searchCondition = buildSearchCondition(params.search);
      if (searchCondition) conditions.push(searchCondition);
      if (params.status) {
        conditions.push(sql`${institutesLive.status} = ${params.status}`);
      }
      if (params.type) {
        conditions.push(sql`${institutesLive.type} = ${params.type}`);
      }
      if (params.groupId) conditions.push(eq(institutesLive.groupId, params.groupId));
      if (params.ungrouped) conditions.push(isNull(institutesLive.groupId));
      if (params.state) conditions.push(sql`${addressStateKey} = ${params.state}`);
      if (params.district?.trim()) {
        const pattern = `%${escapeLikePattern(params.district.trim())}%`;
        conditions.push(sql`${institutesLive.address}->>'district' ILIKE ${pattern}`);
      }

      const where = and(...conditions);
      const limit = params.first ?? 20;

      const [totalResult, records] = await Promise.all([
        tx.select({ value: count() }).from(institutesLive).where(where),
        tx
          .select(listColumns)
          .from(institutesLive)
          .where(and(where, afterCursor(params.after)))
          .orderBy(...LIST_ORDER)
          .limit(limit),
      ]);

      return {
        records: records.map(withCreatedAtCursor) as InstituteListRecord[],
        total: totalResult[0]?.value ?? 0,
      };
    });
  }

  async findByReseller(resellerId: string, id: string): Promise<InstituteRecord | null> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:institute'), async (tx) => {
      const rows = await tx
        .select(instituteLiveColumns)
        .from(institutesLive)
        .where(eq(institutesLive.id, id));
      return (rows[0] as InstituteRecord | undefined) ?? null;
    });
  }

  /** Test institutes (the sandbox, the demo institute) are left out of every count. */
  async statistics(): Promise<InstituteStatistics> {
    return withAdmin(this.db, mkAdminCtx('repository:institute'), async (tx) => {
      const totalResult = await tx
        .select({ value: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES);

      const byStatus = await tx
        .select({ status: institutesLive.status, count: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES)
        .groupBy(institutesLive.status);

      const byType = await tx
        .select({ type: institutesLive.type, count: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES)
        .groupBy(institutesLive.type);

      const byReseller = await tx
        .select({ resellerId: institutesLive.resellerId, count: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES)
        .groupBy(institutesLive.resellerId);

      const recentResult = await tx
        .select({ value: count() })
        .from(institutesLive)
        .where(and(REAL_INSTITUTES, sql`${institutesLive.createdAt} > now() - interval '30 days'`));

      return {
        totalInstitutes: totalResult[0]?.value ?? 0,
        byStatus: byStatus.map((r) => ({ key: r.status, count: r.count })),
        byType: byType.map((r) => ({ key: r.type, count: r.count })),
        byReseller: byReseller.map((r) => ({ resellerId: r.resellerId, count: r.count })),
        recentlyCreated: recentResult[0]?.value ?? 0,
      };
    });
  }

  async statisticsByReseller(
    resellerId: string,
  ): Promise<{ totalInstitutes: number; byStatus: Array<{ key: string; count: number }> }> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:institute'), async (tx) => {
      const totalResult = await tx
        .select({ value: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES);

      const byStatus = await tx
        .select({ status: institutesLive.status, count: count() })
        .from(institutesLive)
        .where(REAL_INSTITUTES)
        .groupBy(institutesLive.status);

      return {
        totalInstitutes: totalResult[0]?.value ?? 0,
        byStatus: byStatus.map((r) => ({ key: r.status, count: r.count })),
      };
    });
  }
}
