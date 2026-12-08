import { sql } from 'drizzle-orm';
import { foreignKey, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sameTenantForeignKey, tenantColumns } from '../../common/columns.ts';
import { competencyLevel } from '../../common/enums.ts';
import { tenantPolicies } from '../../common/rls-policies.ts';
import { institutes } from '../institutes.ts';
import { memberships } from '../memberships.ts';
import { examSchedules } from './exam-schedules.ts';
import { subjectTopics } from './subject-topics.ts';

/**
 * A student's attainment of one {@link subjectTopics} learning outcome in one
 * exam (NEP topic-wise). The 4-level {@link competencyLevel} plus an optional
 * free-text descriptor feed the report card's topic-wise section.
 */
export const examTopicAssessments = pgTable(
  'exam_topic_assessments',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    examScheduleId: uuid('exam_schedule_id').notNull(),
    studentId: uuid('student_id').notNull(),
    subjectTopicId: uuid('subject_topic_id').notNull(),
    competencyLevel: competencyLevel('competency_level').notNull(),
    descriptor: text(),
    ...tenantColumns,
  },
  (table) => [
    sameTenantForeignKey(
      'exam_topic_assessments_subject_topic_id_tenant_fkey',
      [table.subjectTopicId, table.tenantId],
      [subjectTopics.id, subjectTopics.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'exam_topic_assessments_exam_schedule_id_tenant_fkey',
      [table.examScheduleId, table.tenantId],
      [examSchedules.id, examSchedules.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'exam_topic_assessments_student_id_tenant_fkey',
      [table.studentId, table.tenantId],
      [memberships.id, memberships.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    foreignKey({ columns: [table.tenantId], foreignColumns: [institutes.id] })
      .onDelete('cascade')
      .onUpdate('cascade'),
    uniqueIndex('exam_topic_assessments_key')
      .on(table.examScheduleId, table.studentId, table.subjectTopicId)
      .where(sql`${table.deletedAt} IS NULL`),
    index('exam_topic_assessments_tenant_id_idx').on(table.tenantId),
    index('exam_topic_assessments_schedule_id_idx').on(table.examScheduleId),
    index('exam_topic_assessments_student_id_idx').on(table.studentId),
    ...tenantPolicies('exam_topic_assessments'),
  ],
);
