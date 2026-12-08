import { sql } from 'drizzle-orm';
import { date, foreignKey, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { tenantColumns } from '../common/columns.ts';
import { affiliationStatus, boardType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from './institutes.ts';

export const instituteAffiliations = pgTable(
  'institute_affiliations',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    board: boardType().notNull(),
    affiliationStatus: affiliationStatus('affiliation_status').default('PROVISIONAL').notNull(),
    affiliationNumber: text('affiliation_number'),
    grantedLevel: text('granted_level'),
    // Null until the institute enters its affiliation details: the board alone is known at creation.
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    nocNumber: text('noc_number'),
    nocDate: date('noc_date'),
    ...tenantColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    uniqueIndex('institute_affiliations_tenant_board_key')
      .on(table.tenantId, table.board)
      .where(sql`${table.deletedAt} IS NULL`),
    index('institute_affiliations_tenant_id_idx').on(table.tenantId),
    ...tenantPolicies('institute_affiliations'),
  ],
);
