import {
  type CertificateApprovalRecord,
  CertificateStatus,
  type CertificateTemplateSnapshot,
} from '@roviq/common-types';
import { sql } from 'drizzle-orm';
import {
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users.ts';
import {
  sameTenantForeignKey,
  sameTenantOrNoneForeignKey,
  tenantColumns,
} from '../common/columns.ts';
import { certificateStatus } from '../common/enums.ts';
import { tenantPolicies } from '../common/rls-policies.ts';
import { files } from '../storage/files.ts';
import { institutes } from '../tenant/institutes.ts';
import { staffProfiles } from '../user-profiles/staff-profiles.ts';
import { studentProfiles } from '../user-profiles/student-profiles.ts';
import { certificateTemplates } from './certificate-templates.ts';

/**
 * Issued certificates — one row per certificate issued to a student or staff member.
 *
 * Can reference either student_profile_id OR staff_profile_id (not both required).
 * serial_number is unique per tenant. certificate_data JSONB stores the populated
 * template fields at issuance time.
 *
 * Three-tier RLS enforced.
 */
export const issuedCertificates = pgTable(
  'issued_certificates',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    templateId: uuid('template_id').notNull(),
    /** Student receiving the certificate — NULL if issued to staff */
    studentProfileId: uuid('student_profile_id'),
    /** Staff member receiving the certificate — NULL if issued to student */
    staffProfileId: uuid('staff_profile_id'),
    /** Certificate serial number — unique per tenant (e.g., 'CERT/2025-26/BON/001') */
    serialNumber: varchar('serial_number', { length: 50 }).notNull(),

    // ── Status ──────────────────────────────────────────
    /**
     * Certificate lifecycle state:
     * - `draft`: certificate created but not yet submitted for approval
     * - `pending_approval`: submitted and awaiting approval chain sign-off
     * - `approved`: all approvers have signed off
     * - `issued`: certificate issued to the recipient
     * - `cancelled`: certificate voided after issuance (e.g., error found)
     */
    status: certificateStatus('status').notNull().default(CertificateStatus.DRAFT),

    /** Populated template fields frozen at issuance time */
    certificateData: jsonb('certificate_data').notNull(),
    /** The template's approval chain when requested, with each step's decision */
    approvals: jsonb('approvals').$type<CertificateApprovalRecord[]>().notNull().default([]),
    /** The template's name, text and fields when requested: what is approved is what prints */
    templateSnapshot: jsonb('template_snapshot').$type<CertificateTemplateSnapshot>().notNull(),
    /** Set when an institute admin cancelled the certificate before it was issued */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => users.id),
    cancelReason: varchar('cancel_reason', { length: 500 }),
    /** The rendered PDF (purpose CERTIFICATE_PDF); NULL until issue has rendered it. */
    pdfFileId: uuid('pdf_file_id'),
    issuedDate: date('issued_date'),
    issuedBy: uuid('issued_by').references(() => users.id),
    /** Purpose for which the certificate was requested */
    purpose: varchar('purpose', { length: 255 }),
    /** Expiry date — relevant for provisional or time-limited certificates */
    validUntil: date('valid_until'),

    ...tenantColumns,
  },
  (table) => [
    sameTenantOrNoneForeignKey(
      'issued_certificates_pdf_file_id_tenant_or_none_fkey',
      table.pdfFileId,
      files.id,
    ).onDelete('restrict'),
    sameTenantForeignKey(
      'issued_certificates_template_id_tenant_fkey',
      [table.templateId, table.tenantId],
      [certificateTemplates.id, certificateTemplates.tenantId],
    )
      .onDelete('restrict')
      .onUpdate('cascade'),
    sameTenantForeignKey(
      'issued_certificates_staff_profile_id_tenant_fkey',
      [table.staffProfileId, table.tenantId],
      [staffProfiles.id, staffProfiles.tenantId],
    ),
    sameTenantForeignKey(
      'issued_certificates_student_profile_id_tenant_fkey',
      [table.studentProfileId, table.tenantId],
      [studentProfiles.id, studentProfiles.tenantId],
    ),
    foreignKey({
      columns: [table.tenantId],
      foreignColumns: [institutes.id],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    /** Certificate serial number unique per tenant */
    uniqueIndex('uq_certificate_serial').on(table.tenantId, table.serialNumber),
    index('idx_issued_certificates_student').on(table.studentProfileId),
    index('idx_issued_certificates_staff').on(table.staffProfileId),
    index('idx_issued_certificates_tenant_status')
      .on(table.tenantId, table.status)
      .where(sql`${table.deletedAt} IS NULL`),

    ...tenantPolicies('issued_certificates'),
  ],
);
