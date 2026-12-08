import {
  ERASURE_NOTE_MAX_LENGTH,
  ERASURE_REJECTION_REASON_LENGTH,
  type ErasureReport,
  type ErasureRowKey,
} from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sameTenantForeignKey, tenantColumns } from '../common/columns.ts';
import { dataErasureChannel, dataErasureStatus, erasureStudentState } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { guardianProfiles } from '../user-profiles/guardian-profiles.ts';
import { studentProfiles } from '../user-profiles/student-profiles.ts';
import { institutes } from './institutes.ts';
import { memberships } from './memberships.ts';

/**
 * A request to erase a student's personal data, its decision and its result.
 *
 * What is erased is fixed when the request is approved (`student_state`, `policy_version`,
 * `erase_items`): a later change of the institute's setup or of the student's status changes
 * nothing. The trigger `data_erasure_requests_guard` lets a request only move forward and keeps
 * the fixed items, for every role; `roviq_app` may update only the columns of the decision and
 * the run. The reseller role holds no privilege.
 */
export const dataErasureRequests = pgTable(
  'data_erasure_requests',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    studentProfileId: uuid('student_profile_id').notNull(),
    /** The member who asked, or the staff member who recorded a written request. */
    requestedByMembershipId: uuid('requested_by_membership_id').notNull(),
    /** The guardian a written request came from. */
    guardianProfileId: uuid('guardian_profile_id'),
    channel: dataErasureChannel('channel').notNull(),
    note: varchar('note', { length: ERASURE_NOTE_MAX_LENGTH }),
    status: dataErasureStatus('status').default('PENDING').notNull(),
    /** The institute answers by this time. */
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    decidedByMembershipId: uuid('decided_by_membership_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    rejectionReason: varchar('rejection_reason', { length: ERASURE_REJECTION_REASON_LENGTH.max }),
    /** Fixed at approval from the student's academic status. */
    studentState: erasureStudentState('student_state'),
    /** Fixed at approval: the version of the institute's setup. */
    policyVersion: integer('policy_version'),
    /** Fixed at approval: what the run erases. */
    eraseItems: jsonb('erase_items').$type<ErasureRowKey[]>(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    /** Counts and keys, never a value. Grows with the run. */
    report: jsonb('report').$type<ErasureReport>(),
    /** Files the run has detached and not yet removed from storage. */
    pendingFileIds: uuid('pending_file_ids').array().notNull().default(sql`'{}'::uuid[]`),
    failureCode: varchar('failure_code', { length: 60 }),
    ...tenantColumns,
  },
  (table) => [
    sameTenantForeignKey(
      'data_erasure_requests_student_profile_id_tenant_fkey',
      [table.studentProfileId, table.tenantId],
      [studentProfiles.id, studentProfiles.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'data_erasure_requests_requested_by_tenant_fkey',
      [table.requestedByMembershipId, table.tenantId],
      [memberships.id, memberships.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'data_erasure_requests_guardian_profile_id_tenant_fkey',
      [table.guardianProfileId, table.tenantId],
      [guardianProfiles.id, guardianProfiles.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'data_erasure_requests_decided_by_tenant_fkey',
      [table.decidedByMembershipId, table.tenantId],
      [memberships.id, memberships.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    check('chk_erasure_due_after_created', sql`${table.dueAt} > ${table.createdAt}`),
    /** Who decided and when are set exactly once the institute has decided. */
    check(
      'chk_erasure_decided',
      sql`(${table.status} NOT IN ('PENDING', 'WITHDRAWN')) = (${table.decidedAt} IS NOT NULL)
        AND (${table.decidedAt} IS NULL) = (${table.decidedByMembershipId} IS NULL)`,
    ),
    check(
      'chk_erasure_rejection_reason',
      sql`(${table.status} = 'REJECTED') = (${table.rejectionReason} IS NOT NULL)
        AND (${table.rejectionReason} IS NULL OR char_length(${table.rejectionReason}) BETWEEN ${sql.raw(String(ERASURE_REJECTION_REASON_LENGTH.min))} AND ${sql.raw(String(ERASURE_REJECTION_REASON_LENGTH.max))})`,
    ),
    /** What is erased is fixed together, exactly when the request was approved. */
    check(
      'chk_erasure_fixed_at_approval',
      sql`(${table.status} NOT IN ('PENDING', 'REJECTED', 'WITHDRAWN')) = (${table.studentState} IS NOT NULL)
        AND (${table.studentState} IS NULL) = (${table.policyVersion} IS NULL)
        AND (${table.studentState} IS NULL) = (${table.eraseItems} IS NULL)`,
    ),
    check(
      'chk_erasure_items',
      sql`${table.eraseItems} IS NULL OR CASE WHEN jsonb_typeof(${table.eraseItems}) = 'array' THEN jsonb_array_length(${table.eraseItems}) > 0 ELSE false END`,
    ),
    check(
      'chk_erasure_started',
      sql`(${table.status} IN ('IN_PROGRESS', 'COMPLETED', 'FAILED')) = (${table.startedAt} IS NOT NULL)`,
    ),
    /** Completed means everything detached is gone from storage too, and the result is stored. */
    check(
      'chk_erasure_completed',
      sql`(${table.status} = 'COMPLETED') = (${table.completedAt} IS NOT NULL)
        AND (${table.status} <> 'COMPLETED' OR (${table.report} IS NOT NULL AND cardinality(${table.pendingFileIds}) = 0))`,
    ),
    /** Files wait only for a run that began, and each is named. */
    check(
      'chk_erasure_pending_files',
      sql`(cardinality(${table.pendingFileIds}) = 0 OR ${table.status} IN ('IN_PROGRESS', 'FAILED'))
        AND array_position(${table.pendingFileIds}, NULL) IS NULL`,
    ),
    check(
      'chk_erasure_failed',
      sql`(${table.status} = 'FAILED') = (${table.failureCode} IS NOT NULL)`,
    ),

    /** One open request per student. */
    uniqueIndex('uq_data_erasure_requests_open')
      .on(table.tenantId, table.studentProfileId)
      .where(
        sql`${table.status} IN ('PENDING', 'APPROVED', 'IN_PROGRESS', 'FAILED') AND ${table.deletedAt} IS NULL`,
      ),
    /** The staff list: by status, the soonest due first. */
    index('idx_data_erasure_requests_status_due')
      .on(table.tenantId, table.status, table.dueAt)
      .where(sql`${table.deletedAt} IS NULL`),
    /** A student's requests. */
    index('idx_data_erasure_requests_student').on(table.tenantId, table.studentProfileId),

    ...tenantPolicies('data_erasure_requests'),
  ],
);
