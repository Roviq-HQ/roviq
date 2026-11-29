import { Inject, Injectable } from '@nestjs/common';
import {
  GRIEVANCE_OPEN_LIMIT,
  GRIEVANCE_RESPONSE_DAYS,
  GrievanceStatus,
  type InstituteContext,
} from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  grievances,
  grievancesLive,
  guardianProfilesLive,
  memberships,
  studentGuardianLinksLive,
  studentProfilesLive,
  tenantUserProfilesLive,
  withTenant,
} from '@roviq/database';
import { and, count, desc, eq, inArray, isNull, lt, ne, type SQL, sql } from 'drizzle-orm';
import { nextGrievanceNumber } from '../grievance-number.sequence';
import { GrievanceRepository } from './grievance.repository';
import type {
  GrievancePage,
  GrievancePersonRecord,
  GrievanceQuery,
  GrievanceRecord,
  GrievanceTransitionResult,
  OwnGrievanceRecord,
  RaiseGrievanceData,
  RaiseGrievanceResult,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const OWN_LIST_LIMIT = 100;

const IS_OVERDUE = sql<boolean>`(${grievancesLive.status} <> 'RESOLVED' AND ${grievancesLive.dueAt} < now())`;

const columns = {
  id: grievancesLive.id,
  grievanceNumber: grievancesLive.grievanceNumber,
  category: grievancesLive.category,
  description: grievancesLive.description,
  status: grievancesLive.status,
  raisedAt: grievancesLive.createdAt,
  dueAt: grievancesLive.dueAt,
  overdue: IS_OVERDUE,
  response: grievancesLive.response,
  resolvedAt: grievancesLive.resolvedAt,
  raisedById: grievancesLive.raisedByMembershipId,
  resolvedById: grievancesLive.resolvedByMembershipId,
  studentId: grievancesLive.studentProfileId,
} as const;

type GrievanceRow = Omit<GrievanceRecord, 'student' | 'raisedBy' | 'resolvedBy'> & {
  raisedById: string;
  resolvedById: string | null;
  studentId: string | null;
};

/** Names by membership id, the members who left included. */
async function loadMembers(
  tx: DrizzleDB,
  membershipIds: string[],
): Promise<Map<string, GrievancePersonRecord>> {
  if (membershipIds.length === 0) return new Map();
  const rows = await tx
    .select({
      membershipId: memberships.id,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      admissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(memberships) // allow-base-read: a grievance keeps the name of a member who has left
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, memberships.userId),
        eq(tenantUserProfilesLive.tenantId, memberships.tenantId),
      ),
    )
    .leftJoin(studentProfilesLive, eq(studentProfilesLive.membershipId, memberships.id))
    .where(inArray(memberships.id, [...new Set(membershipIds)]));
  return new Map(rows.map(({ membershipId, ...person }) => [membershipId, person]));
}

/** Names by student profile id. */
async function loadStudents(
  tx: DrizzleDB,
  studentIds: string[],
): Promise<Map<string, GrievancePersonRecord>> {
  if (studentIds.length === 0) return new Map();
  const rows = await tx
    .select({
      studentId: studentProfilesLive.id,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      admissionNumber: studentProfilesLive.admissionNumber,
    })
    .from(studentProfilesLive)
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
        eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
      ),
    )
    .where(inArray(studentProfilesLive.id, [...new Set(studentIds)]));
  return new Map(rows.map(({ studentId, ...person }) => [studentId, person]));
}

async function toRecords(tx: DrizzleDB, rows: GrievanceRow[]): Promise<GrievanceRecord[]> {
  // One after the other: both run on the transaction's single connection.
  const members = await loadMembers(
    tx,
    rows.flatMap((row) =>
      row.resolvedById ? [row.raisedById, row.resolvedById] : [row.raisedById],
    ),
  );
  const students = await loadStudents(
    tx,
    rows.flatMap((row) => (row.studentId ? [row.studentId] : [])),
  );
  return rows.map(({ raisedById, resolvedById, studentId, ...row }) => ({
    ...row,
    raisedBy: members.get(raisedById) ?? null,
    resolvedBy: resolvedById ? (members.get(resolvedById) ?? null) : null,
    student: studentId ? (students.get(studentId) ?? null) : null,
  }));
}

async function readOne(
  tx: DrizzleDB,
  tenantId: string,
  id: string,
): Promise<GrievanceRecord | null> {
  const rows = await tx
    .select(columns)
    .from(grievancesLive)
    .where(and(eq(grievancesLive.tenantId, tenantId), eq(grievancesLive.id, id)));
  const [record] = await toRecords(tx, rows);
  return record ?? null;
}

/** Those of the students who are the member's linked children, or the member. */
async function ownStudents(
  tx: DrizzleDB,
  membershipId: string,
  studentIds: string[],
): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set();
  const unique = [...new Set(studentIds)];
  const own = await tx
    .select({ id: studentProfilesLive.id })
    .from(studentProfilesLive)
    .where(
      and(
        inArray(studentProfilesLive.id, unique),
        eq(studentProfilesLive.membershipId, membershipId),
      ),
    );
  const linked = await tx
    .select({ id: studentGuardianLinksLive.studentProfileId })
    .from(studentGuardianLinksLive)
    .innerJoin(
      guardianProfilesLive,
      eq(guardianProfilesLive.id, studentGuardianLinksLive.guardianProfileId),
    )
    .innerJoin(
      studentProfilesLive,
      eq(studentProfilesLive.id, studentGuardianLinksLive.studentProfileId),
    )
    .where(
      and(
        eq(guardianProfilesLive.membershipId, membershipId),
        inArray(studentGuardianLinksLive.studentProfileId, unique),
        isNull(studentGuardianLinksLive.accessRevokedAt),
      ),
    );
  return new Set([...own, ...linked].map((row) => row.id));
}

@Injectable()
export class GrievanceDrizzleRepository extends GrievanceRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async raise(ctx: InstituteContext, data: RaiseGrievanceData): Promise<RaiseGrievanceResult> {
    const { tenantId, membershipId, userId } = ctx;
    return withTenant(this.db, ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`grievance:${tenantId}:${membershipId}`}, 0))`,
      );
      if (
        data.studentProfileId &&
        !(await ownStudents(tx, membershipId, [data.studentProfileId])).has(data.studentProfileId)
      ) {
        return { kind: 'student_not_found' };
      }
      const [unanswered] = await tx
        .select({ n: count() })
        .from(grievancesLive)
        .where(
          and(
            eq(grievancesLive.tenantId, tenantId),
            eq(grievancesLive.raisedByMembershipId, membershipId),
            ne(grievancesLive.status, GrievanceStatus.RESOLVED),
          ),
        );
      if ((unanswered?.n ?? 0) >= GRIEVANCE_OPEN_LIMIT) return { kind: 'limit_reached' };

      const [row] = await tx
        .insert(grievances)
        .values({
          tenantId,
          grievanceNumber: await nextGrievanceNumber(tx, tenantId),
          raisedByMembershipId: membershipId,
          studentProfileId: data.studentProfileId,
          category: data.category,
          description: data.description,
          dueAt: new Date(Date.now() + GRIEVANCE_RESPONSE_DAYS * DAY_MS),
          createdBy: userId,
          updatedBy: userId,
        })
        .returning({ id: grievances.id });
      const record = row && (await readOne(tx, tenantId, row.id));
      if (!record) throw new Error('Grievance insert returned no row');
      return { kind: 'ok', record: { ...record, studentNoLongerLinked: false } };
    });
  }

  async listOwn(ctx: InstituteContext): Promise<OwnGrievanceRecord[]> {
    return withTenant(this.db, ctx, async (tx) => {
      const rows = await tx
        .select(columns)
        .from(grievancesLive)
        .where(
          and(
            eq(grievancesLive.tenantId, ctx.tenantId),
            eq(grievancesLive.raisedByMembershipId, ctx.membershipId),
          ),
        )
        .orderBy(desc(grievancesLive.id))
        .limit(OWN_LIST_LIMIT);
      const linked = await ownStudents(
        tx,
        ctx.membershipId,
        rows.flatMap((row) => (row.studentId ? [row.studentId] : [])),
      );
      const unlinked = new Set(
        rows.filter((row) => row.studentId && !linked.has(row.studentId)).map((row) => row.id),
      );
      const records = await toRecords(
        tx,
        rows.map((row) => (unlinked.has(row.id) ? { ...row, studentId: null } : row)),
      );
      return records.map((record) => ({
        ...record,
        studentNoLongerLinked: unlinked.has(record.id),
      }));
    });
  }

  async list(ctx: InstituteContext, query: GrievanceQuery): Promise<GrievancePage> {
    const filter: SQL | undefined = and(
      eq(grievancesLive.tenantId, ctx.tenantId),
      query.status ? eq(grievancesLive.status, query.status) : undefined,
      query.overdue ? IS_OVERDUE : undefined,
    );
    return withTenant(this.db, ctx, async (tx) => {
      const [total] = await tx.select({ n: count() }).from(grievancesLive).where(filter);
      const rows = await tx
        .select(columns)
        .from(grievancesLive)
        .where(and(filter, query.afterId ? lt(grievancesLive.id, query.afterId) : undefined))
        .orderBy(desc(grievancesLive.id))
        .limit(query.first + 1);
      return {
        records: await toRecords(tx, rows.slice(0, query.first)),
        hasNextPage: rows.length > query.first,
        totalCount: total?.n ?? 0,
      };
    });
  }

  async findById(ctx: InstituteContext, id: string): Promise<GrievanceRecord | null> {
    return withTenant(this.db, ctx, (tx) => readOne(tx, ctx.tenantId, id));
  }

  start(ctx: InstituteContext, id: string): Promise<GrievanceTransitionResult> {
    return this.transition(ctx, id, [GrievanceStatus.OPEN], {
      status: GrievanceStatus.IN_PROGRESS,
    });
  }

  resolve(
    ctx: InstituteContext,
    id: string,
    response: string,
    from: readonly GrievanceStatus[],
  ): Promise<GrievanceTransitionResult> {
    return this.transition(ctx, id, from, {
      status: GrievanceStatus.RESOLVED,
      response,
      resolvedAt: new Date(),
      resolvedByMembershipId: ctx.membershipId,
    });
  }

  /** The institute role may update exactly the columns set here: the raised text stays as it is. */
  private transition(
    ctx: InstituteContext,
    id: string,
    from: readonly GrievanceStatus[],
    set: Pick<typeof grievances.$inferInsert, 'status'> &
      Partial<
        Pick<typeof grievances.$inferInsert, 'response' | 'resolvedAt' | 'resolvedByMembershipId'>
      >,
  ): Promise<GrievanceTransitionResult> {
    return withTenant(this.db, ctx, async (tx) => {
      const rows = await tx
        .update(grievances)
        .set({ ...set, updatedBy: ctx.userId, version: sql`${grievances.version} + 1` })
        .where(
          and(
            eq(grievances.tenantId, ctx.tenantId),
            eq(grievances.id, id),
            inArray(grievances.status, [...from]),
            isNull(grievances.deletedAt),
          ),
        )
        .returning({ id: grievances.id });
      const record = rows[0] && (await readOne(tx, ctx.tenantId, rows[0].id));
      return record ? { kind: 'ok', record } : { kind: 'lost' };
    });
  }
}
