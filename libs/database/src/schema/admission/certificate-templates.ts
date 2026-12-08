import type { CertificateApprovalStep, CertificateTemplateField } from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import {
  boolean,
  foreignKey,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { i18nText, tenantColumns } from '../common/columns.ts';
import { certificateTemplateType } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { institutes } from '../tenant/institutes.ts';

/**
 * Configurable certificate templates — one per certificate type per institute.
 *
 * The wording printed on the certificate, the values the requester types in and the roles that
 * sign it off. Institute setup creates a default template per certificate type.
 *
 * Three-tier RLS enforced.
 */
export const certificateTemplates = pgTable(
  'certificate_templates',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),

    /**
     * Certificate type:
     * - `transfer_certificate`: formal TC issued when student leaves (CBSE 20-field format)
     * - `character_certificate`: attests student's conduct and character
     * - `bonafide_certificate`: proves student is currently enrolled at this institute
     * - `school_leaving_certificate`: Haryana SLC (equivalent of TC for state board)
     * - `study_certificate`: confirms period of study (without transfer)
     * - `dob_certificate`: school record attestation of date of birth
     * - `no_dues_certificate`: confirms all fees/library/lab dues are cleared
     * - `railway_concession`: concession form for student rail travel (Indian Railways)
     * - `attendance_certificate`: attests attendance percentage for a period
     * - `conduct_certificate`: formal conduct/behaviour attestation
     * - `sports_certificate`: participation/achievement in sports events
     * - `merit_certificate`: academic merit/topper certificate
     * - `provisional_certificate`: temporary certificate pending final issuance
     * - `custom`: institute-defined certificate type not covered above
     */
    type: certificateTemplateType('type').notNull(),
    name: i18nText('name').notNull(),
    /**
     * Plain text with `{{placeholder}}` names: Roviq fields (`CERTIFICATE_SYSTEM_FIELDS`) and the
     * template's own fields. Paragraphs are separated by a blank line; markup is dropped when the
     * certificate is printed.
     */
    templateContent: text('template_content'),
    /** The values the requester types in, `{ fields: [{ key, label, required }] }` */
    fieldsSchema: jsonb('fields_schema').$type<{ fields: CertificateTemplateField[] }>().notNull(),
    /** Roles that sign off a certificate, in order, before it is issued; empty: none needed */
    approvalChain: jsonb('approval_chain').$type<CertificateApprovalStep[]>().notNull().default([]),
    /** Whether this template is available for use */
    isActive: boolean('is_active').notNull().default(true),
    /** Board affiliation — 'cbse', 'bseh', 'rbse', or NULL for custom templates */
    boardType: varchar('board_type', { length: 20 }),

    ...tenantColumns,
  },
  (table) => [
    // The target of every same-institute foreign key to this table.
    uniqueIndex('certificate_templates_id_tenant_key').on(table.id, table.tenantId),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    ...tenantPolicies('certificate_templates'),
  ],
);
