import { sql } from 'drizzle-orm';
import { foreignKey, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { i18nText, sameTenantForeignKey, tenantColumns } from '../../common/columns.ts';
import { tenantPolicies } from '../../common/rls-policies.ts';
import { institutes } from '../institutes.ts';
import { standards } from '../standards.ts';
import { subjects } from '../subjects.ts';

/**
 * NEP learning outcomes / topics for a subject (optionally scoped to a standard).
 * Per-student attainment against these is recorded in `exam_topic_assessments`
 * and rendered as the topic-wise / competency section of the report card.
 */
export const subjectTopics = pgTable(
  'subject_topics',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    subjectId: uuid('subject_id').notNull(),
    /** Optional standard scope; null = applies to the subject across standards. */
    standardId: uuid('standard_id'),
    name: i18nText('name').notNull(),
    code: text(),
    /** The expected learning outcome / competency statement. */
    learningOutcome: text('learning_outcome'),
    sequence: integer().default(0).notNull(),
    ...tenantColumns,
  },
  (table) => [
    // The target of every same-institute foreign key to this table.
    uniqueIndex('subject_topics_id_tenant_key').on(table.id, table.tenantId),
    sameTenantForeignKey(
      'subject_topics_subject_id_tenant_fkey',
      [table.subjectId, table.tenantId],
      [subjects.id, subjects.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'subject_topics_standard_id_tenant_fkey',
      [table.standardId, table.tenantId],
      [standards.id, standards.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    foreignKey({ columns: [table.tenantId], foreignColumns: [institutes.id] })
      .onDelete('cascade')
      .onUpdate('cascade'),
    uniqueIndex('subject_topics_subject_standard_code_key')
      .on(table.subjectId, table.standardId, table.code)
      .where(sql`${table.deletedAt} IS NULL`),
    index('subject_topics_tenant_id_idx').on(table.tenantId),
    index('subject_topics_subject_id_idx').on(table.subjectId),
    ...tenantPolicies('subject_topics'),
  ],
);
