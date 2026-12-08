import { sql } from 'drizzle-orm';
import { foreignKey, index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sameTenantForeignKey, tenantColumns } from '../common/columns.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { academicYears } from './academic-years.ts';
import { institutes } from './institutes.ts';
import { sections } from './sections.ts';

/**
 * Where the year rollover sends the students of one section of the previous year, when the admin
 * chose something other than the section of the same name. `academic_year_id` is the year being
 * activated. A trigger (migration `rov-323-year-rollover-section-map`) keeps both sections in
 * the row's institute and the target section in the row's year.
 */
export const yearRolloverSectionMap = pgTable(
  'year_rollover_section_map',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    academicYearId: uuid('academic_year_id').notNull(),
    fromSectionId: uuid('from_section_id').notNull(),
    toSectionId: uuid('to_section_id').notNull(),
    ...tenantColumns,
  },
  (table) => [
    sameTenantForeignKey(
      'year_rollover_section_map_academic_year_id_tenant_fkey',
      [table.academicYearId, table.tenantId],
      [academicYears.id, academicYears.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'year_rollover_section_map_from_section_id_tenant_fkey',
      [table.fromSectionId, table.tenantId],
      [sections.id, sections.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'year_rollover_section_map_to_section_id_tenant_fkey',
      [table.toSectionId, table.tenantId],
      [sections.id, sections.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    index('year_rollover_section_map_tenant_id_idx').on(table.tenantId),
    index('year_rollover_section_map_to_section_id_idx').on(table.toSectionId),
    index('year_rollover_section_map_from_section_id_idx').on(table.fromSectionId),
    uniqueIndex('year_rollover_section_map_year_from_key')
      .on(table.academicYearId, table.fromSectionId)
      .where(sql`deleted_at IS NULL`),
    ...tenantPolicies('year_rollover_section_map'),
  ],
);
