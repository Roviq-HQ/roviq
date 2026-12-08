import { Inject, Injectable } from '@nestjs/common';
import {
  type AppAbility,
  type AppAction,
  BusinessException,
  ErrorCode,
  LEAVE_STATE_MACHINE,
  LeaveStatus,
} from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  filesLive,
  leaveFiles,
  leaveFilesLive,
  leaves,
  leavesLive,
  memberships,
  membershipsLive,
  mkInstituteCtx,
  softDelete,
  studentProfilesLive,
  tenantUserProfilesLive,
  withTenant,
} from '@roviq/database';
import { getRequestContext } from '@roviq/request-context';
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { markFilesDeleted, markFilesReady } from '../../../files/file-attachment.ts';
import { fileLiveColumns } from '../../../files/repositories/file-columns.ts';
import type { FileRecord } from '../../../files/repositories/types.ts';
import { LeaveRepository } from './leave.repository.ts';
import { leaveInScope, mayApplyFor } from './leave-scope.ts';
import type {
  CreateLeaveData,
  LeaveApplicantRecord,
  LeaveListQuery,
  LeaveOnDateQuery,
  LeaveRecord,
  LeaveViewerActions,
  LeaveWriteResult,
  UpdateLeaveData,
} from './types.ts';

// Read projection — `leaves_live` view excludes soft-deleted rows.
const liveColumns = {
  id: leavesLive.id,
  tenantId: leavesLive.tenantId,
  userId: leavesLive.userId,
  startDate: leavesLive.startDate,
  endDate: leavesLive.endDate,
  type: leavesLive.type,
  reason: leavesLive.reason,
  status: leavesLive.status,
  decidedBy: leavesLive.decidedBy,
  createdAt: leavesLive.createdAt,
  updatedAt: leavesLive.updatedAt,
} as const;

const writeReturning = {
  id: leaves.id,
  tenantId: leaves.tenantId,
  userId: leaves.userId,
  startDate: leaves.startDate,
  endDate: leaves.endDate,
  type: leaves.type,
  reason: leaves.reason,
  status: leaves.status,
  decidedBy: leaves.decidedBy,
  createdAt: leaves.createdAt,
  updatedAt: leaves.updatedAt,
} as const;

type LeaveRow = Omit<LeaveRecord, 'files' | 'applicant' | 'decider' | 'viewerCan'>;

const LEAVE_FILE_PURPOSE = 'LEAVE_ATTACHMENT';

async function loadFiles(tx: DrizzleDB, leaveIds: string[]): Promise<Map<string, FileRecord[]>> {
  const byLeave = new Map<string, FileRecord[]>();
  if (leaveIds.length === 0) return byLeave;
  const rows = await tx
    .select({ leaveId: leaveFilesLive.leaveId, ...fileLiveColumns })
    .from(leaveFilesLive)
    .innerJoin(filesLive, eq(filesLive.id, leaveFilesLive.fileId))
    .where(inArray(leaveFilesLive.leaveId, leaveIds))
    .orderBy(asc(leaveFilesLive.id));
  for (const { leaveId, ...file } of rows) {
    const list = byLeave.get(leaveId) ?? [];
    list.push(file);
    byLeave.set(leaveId, list);
  }
  return byLeave;
}

/** Name of each person, and the admission number of a student, keyed by membership id. */
async function loadPeople(
  tx: DrizzleDB,
  membershipIds: string[],
): Promise<Map<string, LeaveApplicantRecord>> {
  const unique = [...new Set(membershipIds)];
  if (unique.length === 0) return new Map();
  const rows = await tx
    .select({
      membershipId: memberships.id,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      admissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(memberships) // allow-base-read: a leave keeps the name of a member who has left
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, memberships.userId),
        eq(tenantUserProfilesLive.tenantId, memberships.tenantId),
      ),
    )
    .leftJoin(studentProfilesLive, eq(studentProfilesLive.membershipId, memberships.id))
    .where(inArray(memberships.id, unique));
  return new Map(rows.map(({ membershipId, ...applicant }) => [membershipId, applicant]));
}

/** The leaves among these that the ability's rules for `action` cover. */
async function idsInScope(
  tx: DrizzleDB,
  leaveIds: string[],
  ability: AppAbility,
  action: AppAction,
): Promise<Set<string>> {
  const inScope = leaveInScope(ability, action, leavesLive.id);
  if (!inScope || leaveIds.length === 0) return new Set(leaveIds);
  const rows = await tx
    .select({ id: leavesLive.id })
    .from(leavesLive)
    .where(and(inArray(leavesLive.id, leaveIds), inScope));
  return new Set(rows.map((row) => row.id));
}

function viewerActions(
  status: LeaveStatus,
  allowed: { update: boolean; withdraw: boolean },
): LeaveViewerActions {
  const can = (next: LeaveStatus) => LEAVE_STATE_MACHINE.canTransition(status, next);
  return {
    approve: allowed.update && can(LeaveStatus.APPROVED),
    reject: allowed.update && can(LeaveStatus.REJECTED),
    cancel: allowed.update && allowed.withdraw && can(LeaveStatus.CANCELLED),
    withdraw: !allowed.update && allowed.withdraw && status === LeaveStatus.PENDING,
  };
}

/** Makes the writes to one person's leaves wait for each other until the transaction ends. */
async function lockApplicant(tx: DrizzleDB, tenantId: string, userId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`leave:${tenantId}:${userId}`}, 0))`,
  );
}

/** A live leave of the person, other than `exceptId`, on some of these dates. */
async function hasOverlap(
  tx: DrizzleDB,
  range: { userId: string; startDate: string; endDate: string },
  options: { statuses: LeaveStatus[]; exceptId?: string },
): Promise<boolean> {
  const rows = await tx
    .select({ id: leavesLive.id })
    .from(leavesLive)
    .where(
      and(
        eq(leavesLive.userId, range.userId),
        inArray(leavesLive.status, options.statuses),
        lte(leavesLive.startDate, range.endDate),
        gte(leavesLive.endDate, range.startDate),
        options.exceptId ? ne(leavesLive.id, options.exceptId) : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

const OPEN_STATUSES: LeaveStatus[] = [LeaveStatus.PENDING, LeaveStatus.APPROVED];

async function toRecords(
  tx: DrizzleDB,
  rows: LeaveRow[],
  ability: AppAbility,
): Promise<LeaveRecord[]> {
  const ids = rows.map((row) => row.id);
  // One after the other: all run on the transaction's single connection.
  const byLeave = await loadFiles(tx, ids);
  const people = await loadPeople(
    tx,
    rows.flatMap((row) => (row.decidedBy ? [row.userId, row.decidedBy] : [row.userId])),
  );
  const updatable = await idsInScope(tx, ids, ability, 'update');
  const withdrawable = await idsInScope(tx, ids, ability, 'withdraw');
  return rows.map((row) => ({
    ...row,
    applicant: people.get(row.userId) ?? null,
    decider: row.decidedBy ? (people.get(row.decidedBy) ?? null) : null,
    viewerCan: viewerActions(row.status, {
      update: updatable.has(row.id),
      withdraw: withdrawable.has(row.id),
    }),
    files: byLeave.get(row.id) ?? [],
  }));
}

async function attachFiles(
  tx: DrizzleDB,
  params: { tenantId: string; userId: string; leaveId: string; fileIds: string[] },
): Promise<void> {
  if (params.fileIds.length === 0) return;
  await markFilesReady(tx, {
    fileIds: params.fileIds,
    purpose: LEAVE_FILE_PURPOSE,
    userId: params.userId,
  });
  await tx.insert(leaveFiles).values(
    params.fileIds.map((fileId) => ({
      tenantId: params.tenantId,
      leaveId: params.leaveId,
      fileId,
      createdBy: params.userId,
      updatedBy: params.userId,
    })),
  );
}

async function detachFiles(
  tx: DrizzleDB,
  params: { userId: string; leaveId: string; fileIds?: string[] },
): Promise<void> {
  const detached = await tx
    .update(leaveFiles)
    .set({ deletedAt: new Date(), deletedBy: params.userId, updatedBy: params.userId })
    .where(
      and(
        eq(leaveFiles.leaveId, params.leaveId),
        isNull(leaveFiles.deletedAt),
        params.fileIds ? inArray(leaveFiles.fileId, params.fileIds) : undefined,
      ),
    )
    .returning({ fileId: leaveFiles.fileId });
  await markFilesDeleted(tx, {
    fileIds: detached.map((row) => row.fileId),
    userId: params.userId,
  });
}

@Injectable()
export class LeaveDrizzleRepository extends LeaveRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  private getTenantId(): string {
    const { tenantId } = getRequestContext();
    if (!tenantId) throw new Error('Tenant context is required');
    return tenantId;
  }

  async findById(id: string, ability: AppAbility): Promise<LeaveRecord | null> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      const rows = await tx
        .select(liveColumns)
        .from(leavesLive)
        .where(and(eq(leavesLive.id, id), leaveInScope(ability, 'read', leavesLive.id)));
      const [record] = await toRecords(tx, rows, ability);
      return record ?? null;
    });
  }

  async list(query: LeaveListQuery, ability: AppAbility): Promise<LeaveRecord[]> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      const conditions = [leaveInScope(ability, 'read', leavesLive.id)];
      if (query.userId) conditions.push(eq(leavesLive.userId, query.userId));
      if (query.status) conditions.push(eq(leavesLive.status, query.status));
      if (query.type) conditions.push(eq(leavesLive.type, query.type));
      // Date-range filter uses overlap semantics:
      //   leave.startDate <= range.endDate AND leave.endDate >= range.startDate
      if (query.endDate) conditions.push(lte(leavesLive.startDate, query.endDate));
      if (query.startDate) conditions.push(gte(leavesLive.endDate, query.startDate));
      const rows = await tx
        .select(liveColumns)
        .from(leavesLive)
        .where(and(...conditions))
        .orderBy(sql`${leavesLive.startDate} DESC`);
      return toRecords(tx, rows, ability);
    });
  }

  async isAllowed(id: string, ability: AppAbility, action: AppAction): Promise<boolean> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      const rows = await tx
        .select({ id: leavesLive.id })
        .from(leavesLive)
        .where(and(eq(leavesLive.id, id), leaveInScope(ability, action, leavesLive.id)));
      return rows.length > 0;
    });
  }

  async canApplyFor(membershipId: string, ability: AppAbility): Promise<boolean> {
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      const rows = await tx
        .select({ id: membershipsLive.id })
        .from(membershipsLive)
        .where(and(eq(membershipsLive.id, membershipId), mayApplyFor(ability, membershipId)));
      return rows.length > 0;
    });
  }

  async create(data: CreateLeaveData, ability: AppAbility): Promise<LeaveWriteResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      await lockApplicant(tx, tenantId, data.userId);
      if (await hasOverlap(tx, data, { statuses: OPEN_STATUSES })) return { kind: 'overlap' };
      const rows = await tx
        .insert(leaves)
        .values({
          tenantId,
          userId: data.userId,
          startDate: data.startDate,
          endDate: data.endDate,
          type: data.type,
          reason: data.reason,
          createdBy: userId,
          updatedBy: userId,
        })
        .returning(writeReturning);
      const [row] = rows;
      if (!row) throw new Error('Leave insert returned no row');
      await attachFiles(tx, { tenantId, userId, leaveId: row.id, fileIds: data.fileIds });
      const [record] = await toRecords(tx, [row], ability);
      if (!record) throw new Error('Leave insert returned no row');
      return { kind: 'ok', record };
    });
  }

  async update(id: string, data: UpdateLeaveData, ability: AppAbility): Promise<LeaveWriteResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      if (data.startDate !== undefined || data.endDate !== undefined) {
        const current = await this.lockLeave(tx, tenantId, id);
        const range = current && {
          userId: current.userId,
          startDate: data.startDate ?? current.startDate,
          endDate: data.endDate ?? current.endDate,
        };
        if (range && (await hasOverlap(tx, range, { statuses: OPEN_STATUSES, exceptId: id }))) {
          return { kind: 'overlap' };
        }
      }
      const rows = await tx
        .update(leaves)
        .set({
          ...(data.startDate !== undefined && { startDate: data.startDate }),
          ...(data.endDate !== undefined && { endDate: data.endDate }),
          ...(data.type !== undefined && { type: data.type }),
          ...(data.reason !== undefined && { reason: data.reason }),
          updatedBy: userId,
        })
        // Only a pending leave is editable; a decision made since the check wins.
        .where(and(eq(leaves.id, id), eq(leaves.status, 'PENDING'), isNull(leaves.deletedAt)))
        .returning(writeReturning);
      if (rows.length === 0)
        throw new BusinessException(ErrorCode.LEAVE_NOT_EDITABLE, `Leave ${id} is not pending`);
      if (data.fileIds !== undefined) {
        const wanted = new Set(data.fileIds);
        const current = (await loadFiles(tx, [id])).get(id) ?? [];
        const currentIds = new Set(current.map((file) => file.id));
        const removed = [...currentIds].filter((fileId) => !wanted.has(fileId));
        const added = [...wanted].filter((fileId) => !currentIds.has(fileId));
        if (removed.length > 0) await detachFiles(tx, { userId, leaveId: id, fileIds: removed });
        await attachFiles(tx, { tenantId, userId, leaveId: id, fileIds: added });
      }
      const [record] = await toRecords(tx, rows, ability);
      if (!record) throw new BusinessException(ErrorCode.LEAVE_NOT_FOUND, `Leave ${id} not found`);
      return { kind: 'ok', record };
    });
  }

  async setStatus(
    id: string,
    from: LeaveStatus,
    status: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    decidedBy: string,
    ability: AppAbility,
  ): Promise<LeaveWriteResult> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      if (status === LeaveStatus.APPROVED) {
        // Pending leaves stored before the overlap rule may overlap: only one can be approved.
        const current = await this.lockLeave(tx, tenantId, id);
        const approved = { statuses: [LeaveStatus.APPROVED], exceptId: id };
        if (current && (await hasOverlap(tx, current, approved))) return { kind: 'overlap' };
      }
      const rows = await tx
        .update(leaves)
        .set({ status, decidedBy, updatedBy: userId, version: sql`${leaves.version} + 1` })
        // The caller was authorised for the leave in status `from`; a decision made meanwhile wins.
        .where(and(eq(leaves.id, id), eq(leaves.status, from), isNull(leaves.deletedAt)))
        .returning(writeReturning);
      const [record] = await toRecords(tx, rows, ability);
      if (!record) {
        throw new BusinessException(
          ErrorCode.INVALID_STATE_TRANSITION,
          `Leave ${id} is no longer ${from}`,
        );
      }
      return { kind: 'ok', record };
    });
  }

  /** Locks the applicant's leaves, then reads the leave: its dates cannot change until the commit. */
  private async lockLeave(tx: DrizzleDB, tenantId: string, id: string) {
    const [owner] = await tx
      .select({ userId: leavesLive.userId })
      .from(leavesLive)
      .where(eq(leavesLive.id, id));
    if (!owner) return null;
    await lockApplicant(tx, tenantId, owner.userId);
    const [row] = await tx
      .select({
        userId: leavesLive.userId,
        startDate: leavesLive.startDate,
        endDate: leavesLive.endDate,
      })
      .from(leavesLive)
      .where(eq(leavesLive.id, id));
    return row ?? null;
  }

  async softDelete(id: string): Promise<void> {
    const tenantId = this.getTenantId();
    const { userId } = getRequestContext();
    await withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      await softDelete(tx, leaves, id);
      await detachFiles(tx, { userId, leaveId: id });
    });
  }

  async approvedOnDate(query: LeaveOnDateQuery): Promise<string[]> {
    if (query.userIds.length === 0) return [];
    const tenantId = this.getTenantId();
    return withTenant(this.db, mkInstituteCtx(tenantId, 'repository:leave'), async (tx) => {
      const rows = await tx
        .select({ userId: leavesLive.userId })
        .from(leavesLive)
        .where(
          and(
            inArray(leavesLive.userId, query.userIds),
            eq(leavesLive.status, 'APPROVED'),
            lte(leavesLive.startDate, query.date),
            gte(leavesLive.endDate, query.date),
          ),
        );
      return rows.map((r) => r.userId);
    });
  }
}
