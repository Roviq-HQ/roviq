import { subject } from '@casl/ability';
import { Inject, Injectable } from '@nestjs/common';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  type AppAbility,
  type AppAction,
  type DataErasureStatus,
  ERASURE_RESPONSE_DAYS,
  ERASURE_STATE_OF_STATUS,
  erasureItemsFor,
  type InstituteContext,
  readErasurePolicy,
} from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  dataErasureRequests,
  dataErasureRequestsLive,
  guardianProfiles,
  guardianProfilesLive,
  instituteConfigs,
  instituteConfigsLive,
  memberships,
  studentGuardianLinks,
  studentGuardianLinksLive,
  studentProfiles,
  studentProfilesLive,
  uniqueViolationConstraint,
  withTenant,
} from '@roviq/database';
import { and, count, desc, eq, inArray, isNull, lt, type SQL, sql } from 'drizzle-orm';
import { loadMembers, loadStudents } from '../../privacy/repositories/person-names';
import { guardianWhoAsked } from '../erasers';
import { withoutOtherRecords } from '../erasure-report';
import { ErasureRequestRepository } from './erasure-request.repository';
import { coversEveryRequest, erasureRequestInScope } from './erasure-scope';
import { tallyErasure, tallyOwnRows } from './erasure-tally';
import type {
  CreateErasureRequestData,
  CreateErasureRequestResult,
  ErasureApprovalExpectation,
  ErasureApprovalResult,
  ErasureDecisionResult,
  ErasurePreviewRecord,
  ErasureRequestPage,
  ErasureRequestQuery,
  ErasureRequestRecord,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_INDEX = 'uq_data_erasure_requests_open';

const IS_OVERDUE = sql<boolean>`(${dataErasureRequestsLive.status} IN ('PENDING', 'APPROVED', 'IN_PROGRESS', 'FAILED') AND ${dataErasureRequestsLive.dueAt} < now())`;

const columns = {
  id: dataErasureRequestsLive.id,
  studentProfileId: dataErasureRequestsLive.studentProfileId,
  requestedById: dataErasureRequestsLive.requestedByMembershipId,
  guardianId: dataErasureRequestsLive.guardianProfileId,
  channel: dataErasureRequestsLive.channel,
  status: dataErasureRequestsLive.status,
  note: dataErasureRequestsLive.note,
  requestedAt: dataErasureRequestsLive.createdAt,
  dueAt: dataErasureRequestsLive.dueAt,
  overdue: IS_OVERDUE,
  decidedById: dataErasureRequestsLive.decidedByMembershipId,
  decidedAt: dataErasureRequestsLive.decidedAt,
  rejectionReason: dataErasureRequestsLive.rejectionReason,
  studentState: dataErasureRequestsLive.studentState,
  policyVersion: dataErasureRequestsLive.policyVersion,
  eraseItems: dataErasureRequestsLive.eraseItems,
  startedAt: dataErasureRequestsLive.startedAt,
  completedAt: dataErasureRequestsLive.completedAt,
  report: dataErasureRequestsLive.report,
  failureCode: dataErasureRequestsLive.failureCode,
} as const;

async function select(tx: DrizzleDB, where: SQL | undefined, limit: number) {
  return tx
    .select(columns)
    .from(dataErasureRequestsLive)
    .where(where)
    .orderBy(desc(dataErasureRequestsLive.id))
    .limit(limit);
}

type Row = Awaited<ReturnType<typeof select>>[number];

/** Membership id by guardian profile id. */
async function loadGuardianMemberships(
  tx: DrizzleDB,
  guardianIds: string[],
): Promise<Map<string, string>> {
  if (guardianIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: guardianProfilesLive.id, membershipId: guardianProfilesLive.membershipId })
    .from(guardianProfilesLive)
    .where(inArray(guardianProfilesLive.id, [...new Set(guardianIds)]));
  return new Map(rows.map((row) => [row.id, row.membershipId]));
}

/** What a request says about the people on it. */
type RequestPeople = Pick<Row, 'id' | 'studentProfileId' | 'requestedById' | 'guardianId'>;

/**
 * The requests this user has a part in, whichever membership they act with: they asked, the
 * written request came from them, they are or were linked to the student as a guardian, or they
 * are the student.
 */
async function ownRequests(
  tx: DrizzleDB,
  { tenantId, userId }: InstituteContext,
  rows: RequestPeople[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const askedAs = await tx
    .select({ id: memberships.id })
    .from(memberships) // allow-base-read: a membership that ended is still the person's
    .where(
      and(
        eq(memberships.tenantId, tenantId),
        eq(memberships.userId, userId),
        inArray(
          memberships.id,
          rows.map((row) => row.requestedById),
        ),
      ),
    );
  const guardianAs = await tx
    .select({ id: guardianProfiles.id })
    .from(guardianProfiles) // allow-base-read: a deleted profile is still the person's
    .where(and(eq(guardianProfiles.tenantId, tenantId), eq(guardianProfiles.userId, userId)));
  const guardianIds = guardianAs.map((row) => row.id);
  const children =
    guardianIds.length === 0
      ? []
      : await tx
          .select({ id: studentGuardianLinks.studentProfileId })
          .from(studentGuardianLinks) // allow-base-read: a removed link still makes it their child
          .where(
            and(
              eq(studentGuardianLinks.tenantId, tenantId),
              inArray(studentGuardianLinks.guardianProfileId, guardianIds),
              inArray(
                studentGuardianLinks.studentProfileId,
                rows.map((row) => row.studentProfileId),
              ),
            ),
          );
  const studentAs = await tx
    .select({ id: studentProfiles.id })
    .from(studentProfiles) // allow-base-read: a former student is still the person
    .where(
      and(
        eq(studentProfiles.tenantId, tenantId),
        eq(studentProfiles.userId, userId),
        inArray(
          studentProfiles.id,
          rows.map((row) => row.studentProfileId),
        ),
      ),
    );
  const themself = new Set(studentAs.map((row) => row.id));
  const asked = new Set(askedAs.map((row) => row.id));
  const linked = new Set(children.map((row) => row.id));
  return new Set(
    rows
      .filter(
        (row) =>
          asked.has(row.requestedById) ||
          (row.guardianId !== null && guardianIds.includes(row.guardianId)) ||
          linked.has(row.studentProfileId) ||
          themself.has(row.studentProfileId),
      )
      .map((row) => row.id),
  );
}

const linkKey = (studentProfileId: string, membershipId: string) =>
  `${studentProfileId} ${membershipId}`;

/** Student and membership of every guardian who has access to one of these students. */
async function loadOpenLinks(tx: DrizzleDB, studentIds: string[]): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set();
  const rows = await tx
    .select({
      studentProfileId: studentGuardianLinksLive.studentProfileId,
      membershipId: guardianProfilesLive.membershipId,
    })
    .from(studentGuardianLinksLive)
    .innerJoin(
      guardianProfilesLive,
      eq(guardianProfilesLive.id, studentGuardianLinksLive.guardianProfileId),
    )
    .where(
      and(
        inArray(studentGuardianLinksLive.studentProfileId, [...new Set(studentIds)]),
        isNull(studentGuardianLinksLive.accessRevokedAt),
      ),
    );
  return new Set(rows.map((row) => linkKey(row.studentProfileId, row.membershipId)));
}

/** A row as this caller may see it: another family member's note and names stay with the staff. */
async function toRecords(
  tx: DrizzleDB,
  access: InstituteReadAccess,
  rows: Row[],
): Promise<ErasureRequestRecord[]> {
  const { user, ability } = access;
  const staff = coversEveryRequest(ability, 'read');
  // One after the other: all run on the transaction's single connection.
  const studentIds = rows.map((row) => row.studentProfileId);
  const students = await loadStudents(tx, studentIds, { deleted: staff });
  const own = await ownRequests(tx, user, rows);
  const decides = mayDecide(access);
  const openLinks = staff ? await loadOpenLinks(tx, studentIds) : new Set<string>();
  const guardianMemberships = staff
    ? await loadGuardianMemberships(
        tx,
        rows.flatMap((row) => (row.guardianId ? [row.guardianId] : [])),
      )
    : new Map<string, string>();
  const members = staff
    ? await loadMembers(tx, [
        ...rows.flatMap((row) =>
          row.decidedById ? [row.requestedById, row.decidedById] : [row.requestedById],
        ),
        ...guardianMemberships.values(),
      ])
    : new Map();
  return rows.map(({ requestedById, guardianId, decidedById, ...row }) => {
    const requestedByCaller = requestedById === user.membershipId;
    const guardianMembership = guardianId ? guardianMemberships.get(guardianId) : undefined;
    return {
      ...row,
      student: students.get(row.studentProfileId) ?? null,
      note: staff || requestedByCaller ? row.note : null,
      requestedByCaller,
      requestedBy: members.get(requestedById) ?? null,
      guardian: guardianMembership ? (members.get(guardianMembership) ?? null) : null,
      decidedBy: decidedById ? (members.get(decidedById) ?? null) : null,
      report: row.report && !decides ? withoutOtherRecords(row.report) : row.report,
      failureCode: staff ? row.failureCode : null,
      isOwnRequest: own.has(row.id),
      requesterStillLinked:
        staff && row.channel === 'PORTAL'
          ? openLinks.has(linkKey(row.studentProfileId, requestedById))
          : null,
      canWithdraw:
        requestedByCaller &&
        row.status === 'PENDING' &&
        ability.can(
          'withdraw',
          subject('DataErasureRequest', {
            id: row.id,
            tenantId: user.tenantId,
            studentProfileId: row.studentProfileId,
            requestedByMembershipId: requestedById,
            status: row.status,
          }),
        ),
    };
  });
}

/** What the approve operation asks: every row, and a session of the person's own. */
function mayDecide({ user, ability }: InstituteReadAccess): boolean {
  return !user.isImpersonated && coversEveryRequest(ability, 'approve');
}

/** Asked on the row: a guardian's rules name their linked children. */
function mayFor(
  ability: AppAbility,
  action: AppAction,
  ctx: InstituteContext,
  studentProfileId: string,
): boolean {
  return ability.can(
    action,
    subject('DataErasureRequest', {
      tenantId: ctx.tenantId,
      studentProfileId,
      requestedByMembershipId: ctx.membershipId,
    }),
  );
}

async function readOne(
  tx: DrizzleDB,
  access: InstituteReadAccess,
  id: string,
  action: AppAction = 'read',
): Promise<ErasureRequestRecord | null> {
  const rows = await select(
    tx,
    and(
      eq(dataErasureRequestsLive.tenantId, access.user.tenantId),
      eq(dataErasureRequestsLive.id, id),
      erasureRequestInScope(access.ability, action),
    ),
    1,
  );
  const [record] = await toRecords(tx, access, rows);
  return record ?? null;
}

@Injectable()
export class ErasureRequestDrizzleRepository extends ErasureRequestRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async create(
    access: InstituteReadAccess,
    data: CreateErasureRequestData,
  ): Promise<CreateErasureRequestResult> {
    const { user, ability } = access;
    const { tenantId, membershipId, userId } = user;
    const written = coversEveryRequest(ability, 'create');
    try {
      return await withTenant(this.db, user, async (tx): Promise<CreateErasureRequestResult> => {
        const [student] = await tx
          .select({ id: studentProfilesLive.id })
          .from(studentProfilesLive)
          .where(
            and(
              eq(studentProfilesLive.tenantId, tenantId),
              eq(studentProfilesLive.id, data.studentProfileId),
            ),
          );
        if (!student || !mayFor(ability, 'create', user, student.id)) {
          return { kind: 'student_not_found' };
        }
        if (data.guardianProfileId) {
          if (!written) return { kind: 'guardian_not_allowed' };
          const [link] = await tx
            .select({ id: studentGuardianLinksLive.id })
            .from(studentGuardianLinksLive)
            .where(
              and(
                eq(studentGuardianLinksLive.tenantId, tenantId),
                eq(studentGuardianLinksLive.studentProfileId, student.id),
                eq(studentGuardianLinksLive.guardianProfileId, data.guardianProfileId),
                // A guardian whose access was closed has no say about the student.
                isNull(studentGuardianLinksLive.accessRevokedAt),
              ),
            );
          if (!link) return { kind: 'guardian_not_found' };
        }
        const [row] = await tx
          .insert(dataErasureRequests)
          .values({
            tenantId,
            studentProfileId: student.id,
            requestedByMembershipId: membershipId,
            guardianProfileId: data.guardianProfileId,
            channel: written ? 'WRITTEN' : 'PORTAL',
            note: data.note,
            dueAt: new Date(Date.now() + ERASURE_RESPONSE_DAYS * DAY_MS),
            createdBy: userId,
            updatedBy: userId,
          })
          .returning({ id: dataErasureRequests.id });
        const record = row && (await readOne(tx, access, row.id));
        if (!record) throw new Error('The request cannot be read back by its author');
        return { kind: 'ok', record };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === OPEN_INDEX) return { kind: 'already_open' };
      throw err;
    }
  }

  async list(access: InstituteReadAccess, query: ErasureRequestQuery): Promise<ErasureRequestPage> {
    const filter = and(
      eq(dataErasureRequestsLive.tenantId, access.user.tenantId),
      erasureRequestInScope(access.ability, 'read'),
      query.status ? eq(dataErasureRequestsLive.status, query.status) : undefined,
      query.overdue ? IS_OVERDUE : undefined,
      query.studentProfileId
        ? eq(dataErasureRequestsLive.studentProfileId, query.studentProfileId)
        : undefined,
    );
    return withTenant(this.db, access.user, async (tx) => {
      const [total] = await tx.select({ n: count() }).from(dataErasureRequestsLive).where(filter);
      const rows = await select(
        tx,
        and(filter, query.afterId ? lt(dataErasureRequestsLive.id, query.afterId) : undefined),
        query.first + 1,
      );
      return {
        records: await toRecords(tx, access, rows.slice(0, query.first)),
        hasNextPage: rows.length > query.first,
        totalCount: total?.n ?? 0,
      };
    });
  }

  findById(access: InstituteReadAccess, id: string): Promise<ErasureRequestRecord | null> {
    return withTenant(this.db, access.user, (tx) => readOne(tx, access, id));
  }

  async preview(
    access: InstituteReadAccess,
    studentProfileId: string,
  ): Promise<ErasurePreviewRecord | null> {
    const { user, ability } = access;
    const { tenantId } = user;
    const read = await withTenant(this.db, user, async (tx) => {
      const [student] = await tx
        .select({
          id: studentProfiles.id,
          userId: studentProfiles.userId,
          membershipId: studentProfiles.membershipId,
          academicStatus: studentProfiles.academicStatus,
        })
        .from(studentProfiles) // allow-base-read: staff decide about a deleted student too
        .where(
          and(
            eq(studentProfiles.tenantId, tenantId),
            eq(studentProfiles.id, studentProfileId),
            coversEveryRequest(ability, 'read') ? undefined : isNull(studentProfiles.deletedAt),
          ),
        );
      if (!student || !mayFor(ability, 'read', user, student.id)) return null;
      const [config] = await tx
        .select({ erasurePolicy: instituteConfigsLive.erasurePolicy })
        .from(instituteConfigsLive)
        .where(eq(instituteConfigsLive.tenantId, tenantId));
      return {
        student,
        policy: readErasurePolicy(config?.erasurePolicy),
        deciding: await this.requestToDecide(tx, access, student.id),
      };
    });
    if (!read) return null;
    const { student, policy, deciding } = read;
    const exact = deciding !== null;
    const studentState = ERASURE_STATE_OF_STATUS[student.academicStatus];
    if (!policy) {
      return { studentState, policySet: false, policyVersion: null, exact: false, items: [] };
    }
    const subjectOf = {
      tenantId,
      studentProfileId: student.id,
      userId: student.userId,
      membershipId: student.membershipId,
    };
    const held = deciding
      ? await tallyErasure(this.db, user, { ...subjectOf, ...deciding })
      : await tallyOwnRows(this.db, user, subjectOf);
    const ticked = new Set(erasureItemsFor(policy.rows, studentState));
    return {
      studentState,
      policySet: true,
      policyVersion: policy.version,
      exact,
      items: held.map((item) =>
        ticked.has(item.key)
          ? { ...item, ticked: true }
          : {
              key: item.key,
              ticked: false,
              erased: item.erased === null ? null : 0,
              kept: item.erased === null || item.kept === null ? null : item.erased + item.kept,
              reason: 'SETUP' as const,
            },
      ),
    };
  }

  /**
   * The request the caller may approve now: pending for the student here. Exact counts depend on
   * what the person's other records need, so they are for that decision only.
   */
  private async requestToDecide(
    tx: DrizzleDB,
    access: InstituteReadAccess,
    studentProfileId: string,
  ): Promise<{ guardianProfileId: string | null } | null> {
    const { user } = access;
    if (!mayDecide(access)) return null;
    // At most one: an index allows a student one open request.
    const [pending] = await tx
      .select({
        id: dataErasureRequestsLive.id,
        studentProfileId: dataErasureRequestsLive.studentProfileId,
        requestedById: dataErasureRequestsLive.requestedByMembershipId,
        guardianId: dataErasureRequestsLive.guardianProfileId,
        channel: dataErasureRequestsLive.channel,
      })
      .from(dataErasureRequestsLive)
      .where(
        and(
          eq(dataErasureRequestsLive.tenantId, user.tenantId),
          eq(dataErasureRequestsLive.studentProfileId, studentProfileId),
          eq(dataErasureRequestsLive.status, 'PENDING'),
        ),
      );
    // Somebody else approves it, so recording a request opens nothing to its author.
    if (!pending || (await ownRequests(tx, user, [pending])).has(pending.id)) return null;
    return {
      guardianProfileId: await guardianWhoAsked(tx, {
        tenantId: user.tenantId,
        channel: pending.channel,
        guardianProfileId: pending.guardianId,
        requestedByMembershipId: pending.requestedById,
      }),
    };
  }

  /** Whoever asked takes it back, whatever their role is. */
  withdraw(access: InstituteReadAccess, id: string): Promise<ErasureDecisionResult> {
    return this.decide(access, id, 'withdraw', { status: 'WITHDRAWN' });
  }

  reject(access: InstituteReadAccess, id: string, reason: string): Promise<ErasureDecisionResult> {
    return this.decide(access, id, 'reject', {
      status: 'REJECTED',
      rejectionReason: reason,
      decidedAt: new Date(),
      decidedByMembershipId: access.user.membershipId,
    });
  }

  approve(
    access: InstituteReadAccess,
    id: string,
    expected: ErasureApprovalExpectation,
  ): Promise<ErasureApprovalResult> {
    const { user } = access;
    const { tenantId } = user;
    return withTenant(this.db, user, async (tx): Promise<ErasureApprovalResult> => {
      const current = await this.lockPending(tx, access, id, 'approve');
      if (current.kind !== 'pending') return current;
      const { request } = current;
      if ((await ownRequests(tx, user, [request])).has(id)) return { kind: 'own_request' };
      // Locked until the commit: the setup and the status stay as they are read here.
      const [config] = await tx
        .select({ erasurePolicy: instituteConfigs.erasurePolicy })
        .from(instituteConfigs) // allow-base-read: the row is locked; the filter is the view's
        .where(and(eq(instituteConfigs.tenantId, tenantId), isNull(instituteConfigs.deletedAt)))
        .for('share');
      const policy = readErasurePolicy(config?.erasurePolicy);
      if (!policy) return { kind: 'policy_not_set' };
      const [student] = await tx
        .select({ academicStatus: studentProfiles.academicStatus })
        .from(studentProfiles) // allow-base-read: the row is locked; a deleted student counts
        .where(
          and(
            eq(studentProfiles.tenantId, tenantId),
            eq(studentProfiles.id, request.studentProfileId),
          ),
        )
        .for('share');
      if (!student) return { kind: 'not_found' };
      const studentState = ERASURE_STATE_OF_STATUS[student.academicStatus];
      if (policy.version !== expected.policyVersion || studentState !== expected.studentState) {
        return { kind: 'changed' };
      }
      const eraseItems = erasureItemsFor(policy.rows, studentState);
      if (eraseItems.length === 0) return { kind: 'nothing_to_erase' };
      return this.write(tx, access, id, {
        status: 'APPROVED',
        studentState,
        policyVersion: policy.version,
        eraseItems,
        decidedAt: new Date(),
        decidedByMembershipId: user.membershipId,
      });
    });
  }

  private decide(
    access: InstituteReadAccess,
    id: string,
    action: AppAction,
    set: Partial<typeof dataErasureRequests.$inferInsert>,
  ): Promise<ErasureDecisionResult> {
    return withTenant(this.db, access.user, async (tx) => {
      const current = await this.lockPending(tx, access, id, action);
      if (
        current.kind === 'pending' &&
        action === 'withdraw' &&
        current.request.requestedById !== access.user.membershipId
      ) {
        return { kind: 'not_requester' };
      }
      return current.kind === 'pending' ? this.write(tx, access, id, set) : current;
    });
  }

  /** A request the caller may not act on answers like one that does not exist. */
  private async lockPending(
    tx: DrizzleDB,
    access: InstituteReadAccess,
    id: string,
    action: AppAction,
  ): Promise<
    | { kind: 'pending'; request: RequestPeople }
    | { kind: 'not_found' }
    | { kind: 'wrong_status'; status: DataErasureStatus }
  > {
    const visible = await readOne(tx, access, id, action);
    if (!visible) return { kind: 'not_found' };
    const [row] = await tx
      .select({
        id: dataErasureRequests.id,
        status: dataErasureRequests.status,
        studentProfileId: dataErasureRequests.studentProfileId,
        requestedById: dataErasureRequests.requestedByMembershipId,
        guardianId: dataErasureRequests.guardianProfileId,
      })
      .from(dataErasureRequests) // allow-base-read: the row is locked; the read above used the view
      .where(
        and(
          eq(dataErasureRequests.tenantId, access.user.tenantId),
          eq(dataErasureRequests.id, id),
          isNull(dataErasureRequests.deletedAt),
        ),
      )
      .for('update');
    if (!row) return { kind: 'not_found' };
    return row.status === 'PENDING'
      ? { kind: 'pending', request: row }
      : { kind: 'wrong_status', status: row.status };
  }

  private async write(
    tx: DrizzleDB,
    access: InstituteReadAccess,
    id: string,
    set: Partial<typeof dataErasureRequests.$inferInsert>,
  ): Promise<ErasureDecisionResult> {
    const { tenantId, userId } = access.user;
    await tx
      .update(dataErasureRequests)
      .set({ ...set, updatedBy: userId, version: sql`${dataErasureRequests.version} + 1` })
      .where(
        and(
          eq(dataErasureRequests.tenantId, tenantId),
          eq(dataErasureRequests.id, id),
          eq(dataErasureRequests.status, 'PENDING'),
          isNull(dataErasureRequests.deletedAt),
        ),
      );
    const record = await readOne(tx, access, id);
    return record ? { kind: 'ok', record } : { kind: 'not_found' };
  }
}
