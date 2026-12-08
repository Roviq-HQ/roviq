import {
  GRIEVANCE_DESCRIPTION_MAX_LENGTH,
  GRIEVANCE_DESCRIPTION_MIN_LENGTH,
  GRIEVANCE_RESPONSE_MAX_LENGTH,
} from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sameTenantForeignKey, tenantColumns } from '../common/columns.ts';
import { grievanceCategory, grievanceStatus } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { studentProfiles } from '../user-profiles/student-profiles.ts';
import { institutes } from './institutes.ts';
import { memberships } from './memberships.ts';

/**
 * A concern about personal data that a member raises with the institute, and its answer.
 *
 * What was raised never changes: `roviq_app` may update only the status, the answer and the
 * tracking columns (column grants), so it cannot edit the text or soft-delete the row. The
 * trigger `grievances_guard` lets a grievance start only as OPEN, move only forward, and
 * freezes the answer once RESOLVED, for every role. The reseller role holds no privilege.
 */
export const grievances = pgTable(
  'grievances',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    /** `GRV-000001`, from the `grv_no` tenant sequence. */
    grievanceNumber: varchar('grievance_number', { length: 20 }).notNull(),
    /** The member who raised it. */
    raisedByMembershipId: uuid('raised_by_membership_id').notNull(),
    /** The child it concerns, when it concerns one. */
    studentProfileId: uuid('student_profile_id'),
    category: grievanceCategory('category').notNull(),
    description: text('description').notNull(),
    status: grievanceStatus('status').default('OPEN').notNull(),
    /** The answer is due by this time. */
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    /** The institute's answer; set when the grievance is resolved. */
    response: text('response'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByMembershipId: uuid('resolved_by_membership_id'),
    ...tenantColumns,
  },
  (table) => [
    sameTenantForeignKey(
      'grievances_raised_by_membership_id_tenant_fkey',
      [table.raisedByMembershipId, table.tenantId],
      [memberships.id, memberships.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'grievances_student_profile_id_tenant_fkey',
      [table.studentProfileId, table.tenantId],
      [studentProfiles.id, studentProfiles.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'grievances_resolved_by_membership_id_tenant_fkey',
      [table.resolvedByMembershipId, table.tenantId],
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

    check('chk_grievance_number', sql`${table.grievanceNumber} ~ '^GRV-[0-9]{6,}$'`),
    check(
      'chk_grievance_description_length',
      sql`char_length(${table.description}) BETWEEN ${sql.raw(String(GRIEVANCE_DESCRIPTION_MIN_LENGTH))} AND ${sql.raw(String(GRIEVANCE_DESCRIPTION_MAX_LENGTH))}`,
    ),
    check(
      'chk_grievance_response_length',
      sql`${table.response} IS NULL OR char_length(${table.response}) BETWEEN 1 AND ${sql.raw(String(GRIEVANCE_RESPONSE_MAX_LENGTH))}`,
    ),
    /** The answer, its time and its author are all set exactly when the grievance is resolved. */
    check(
      'chk_grievance_resolved',
      sql`(${table.status} = 'RESOLVED') = (${table.response} IS NOT NULL)
        AND (${table.status} = 'RESOLVED') = (${table.resolvedAt} IS NOT NULL)
        AND (${table.status} = 'RESOLVED') = (${table.resolvedByMembershipId} IS NOT NULL)`,
    ),
    check('chk_grievance_due_after_raised', sql`${table.dueAt} > ${table.createdAt}`),

    /** The staff list: by status, the soonest due first. */
    index('idx_grievances_status_due')
      .on(table.tenantId, table.status, table.dueAt)
      .where(sql`${table.deletedAt} IS NULL`),
    uniqueIndex('uq_grievances_tenant_number')
      .on(table.tenantId, table.grievanceNumber)
      .where(sql`${table.deletedAt} IS NULL`),
    /** A member's own grievances. */
    index('idx_grievances_raised_by').on(table.tenantId, table.raisedByMembershipId),

    ...tenantPolicies('grievances'),
  ],
);
