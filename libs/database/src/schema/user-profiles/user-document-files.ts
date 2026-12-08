import { sql } from 'drizzle-orm';
import { foreignKey, index, pgTable, smallint, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import {
  sameTenantForeignKey,
  sameTenantOrNoneForeignKey,
  tenantColumns,
} from '../common/columns.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { files } from '../storage/files.ts';
import { institutes } from '../tenant/institutes.ts';
import { userDocuments } from './user-documents.ts';

/** Pages of a document an institute holds of a person, in order. */
export const userDocumentFiles = pgTable(
  'user_document_files',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    documentId: uuid('document_id').notNull(),
    fileId: uuid('file_id').notNull(),
    /** Page order within the document, starting at 0. */
    position: smallint('position').notNull(),
    ...tenantColumns,
  },
  (table) => [
    sameTenantOrNoneForeignKey(
      'user_document_files_file_id_tenant_or_none_fkey',
      table.fileId,
      files.id,
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'user_document_files_document_id_tenant_fkey',
      [table.documentId, table.tenantId],
      [userDocuments.id, userDocuments.tenantId],
    )
      .onDelete('cascade')
      .onUpdate('cascade'),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    index('user_document_files_tenant_id_idx').on(table.tenantId),
    index('user_document_files_document_id_idx').on(table.documentId),
    // Unfiltered: the file sweeper and the foreign-key check on deleting a file look up rows of any state.
    index('user_document_files_file_id_idx').on(table.fileId),
    // A file belongs to one record only.
    uniqueIndex('user_document_files_file_id_key').on(table.fileId).where(sql`deleted_at IS NULL`),
    ...tenantPolicies('user_document_files'),
  ],
);
