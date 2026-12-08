import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  foreignKey,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import { tenantColumns } from '../common/columns.ts';
import { userDocumentType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';

/**
 * Scans an institute holds of a person's identity and academic documents. Each institute has its
 * own rows; another institute of the same person cannot read them.
 *
 * The scans themselves are rows in `files`, linked through `user_document_files`. Document
 * verification workflow tracks approval/rejection status.
 */
export const userDocuments = pgTable(
  'user_documents',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    /**
     * Document type — determines required fields and validation rules.
     *
     * - `birth_certificate`: mandatory for admission
     * - `tc_incoming`: transfer certificate from previous institute
     * - `report_card`: previous year academic report
     * - `aadhaar_card`: scanned copy of Aadhaar card
     * - `caste_certificate`: for social category verification (SC/ST/OBC)
     * - `income_certificate`: for RTE/EWS/fee concession eligibility
     * - `ews_certificate`: Economically Weaker Section certificate
     * - `medical_certificate`: for CWSN students or medical conditions
     * - `disability_certificate`: RPWD Act 2016 disability certificate
     * - `address_proof`: utility bill, rental agreement, etc.
     * - `passport_photo`: passport-size photo (used for board registration)
     * - `family_photo`: family photograph (used for some state portals)
     * - `bpl_card`: Below Poverty Line card
     * - `transfer_order`: staff transfer order document
     * - `noc`: No Objection Certificate
     * - `affidavit`: legal affidavit (e.g., name change, single parent)
     * - `other`: catch-all for institute-specific documents
     */
    type: userDocumentType('type').notNull(),
    description: varchar('description', { length: 255 }),
    /** Document's own reference/serial number (e.g., TC number, certificate number) */
    referenceNumber: varchar('reference_number', { length: 100 }),

    /** Whether this document has been verified by an admin */
    isVerified: boolean('is_verified').default(false).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id),
    /** Reason for rejection — populated when admin rejects a document upload */
    rejectionReason: varchar('rejection_reason', { length: 255 }),
    /** Document expiry date — relevant for certificates with validity periods */
    expiryDate: date('expiry_date'),

    ...tenantColumns,
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),
    // The target of the pages' key.
    uniqueIndex('user_documents_id_tenant_key').on(table.id, table.tenantId),
    index('idx_user_documents_tenant_user_type').on(table.tenantId, table.userId, table.type),
    index('idx_user_documents_user_id').on(table.userId),
    ...tenantPolicies('user_documents'),
  ],
);
