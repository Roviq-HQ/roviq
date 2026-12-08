import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tenantColumns } from '../common/columns.ts';
import { subjectType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from './institutes.ts';

export const subjects = pgTable(
  'subjects',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    name: text().notNull(),
    shortName: text('short_name'),
    boardCode: text('board_code'),
    type: subjectType().default('ACADEMIC').notNull(),
    isMandatory: boolean('is_mandatory').default(false).notNull(),
    hasPractical: boolean('has_practical').default(false).notNull(),
    theoryMarks: integer('theory_marks'),
    practicalMarks: integer('practical_marks'),
    internalMarks: integer('internal_marks'),
    isElective: boolean('is_elective').default(false).notNull(),
    electiveGroup: text('elective_group'),
    ...tenantColumns,
  },
  (table) => [
    // The target of every same-institute foreign key to this table.
    uniqueIndex('subjects_id_tenant_key').on(table.id, table.tenantId),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    index('subjects_tenant_id_idx').on(table.tenantId),
    index('subjects_type_idx').on(table.type),
    ...tenantPolicies('subjects'),
  ],
);
