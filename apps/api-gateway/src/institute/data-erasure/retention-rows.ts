import {
  type DataRetention,
  ERASED_PHONE,
  ERASED_TEXT,
  RETENTION_APPLICATION_STATUSES,
  RETENTION_ENQUIRY_STATUSES,
} from '@roviq/common-types';
import { admissionApplications, enquiries } from '@roviq/database';
import { and, inArray, isNull, type SQL, sql } from 'drizzle-orm';

/** What the personal columns of an erased enquiry hold. The other columns stay, so counts do. */
export const ERASED_ENQUIRY = {
  studentName: ERASED_TEXT,
  dateOfBirth: null,
  parentName: ERASED_TEXT,
  parentPhone: ERASED_PHONE,
  parentEmail: null,
  referredBy: null,
  previousSchool: null,
  siblingAdmissionNo: null,
  specialNeeds: null,
  notes: null,
} satisfies Partial<typeof enquiries.$inferInsert>;

/** What the personal columns of an erased application hold. */
export const ERASED_APPLICATION = {
  formData: {},
  rejectionReason: null,
} satisfies Partial<typeof admissionApplications.$inferInsert>;

/** The moment a period counts from is the moment the row was closed, on the institute's calendar. */
export interface RetentionClock {
  now: Date;
  timezone: string;
}

// `closed_at` is NULL in every open status, and NULL is never past a period.
function pastPeriod(
  column: typeof enquiries.closedAt | typeof admissionApplications.closedAt,
  period: SQL,
  { now, timezone }: RetentionClock,
): SQL {
  return sql`(${column} AT TIME ZONE ${timezone}::text) + ${period} <= (${now.toISOString()}::timestamptz AT TIME ZONE ${timezone}::text)`;
}

/**
 * Enquiries of the institute (row security) the period covers, that still hold personal data. The
 * correlated names are written out: drizzle drops them in a statement on one table. Deleted rows
 * count too, they hold the same data.
 */
export function enquiriesDue(period: DataRetention['closedEnquiryMonths'], clock: RetentionClock) {
  if (period === null) return undefined;
  return and(
    inArray(enquiries.status, [...RETENTION_ENQUIRY_STATUSES]),
    pastPeriod(enquiries.closedAt, sql`make_interval(months => ${period}::int)`, clock),
    sql`((${enquiries.studentName}, ${enquiries.parentName}, ${enquiries.parentPhone}) IS DISTINCT FROM (${ERASED_TEXT}, ${ERASED_TEXT}, ${ERASED_PHONE})
      OR num_nonnulls(${enquiries.dateOfBirth}, ${enquiries.parentEmail}, ${enquiries.referredBy}, ${enquiries.previousSchool}, ${enquiries.siblingAdmissionNo}, ${enquiries.specialNeeds}, ${enquiries.notes}) > 0)`,
    // An application that is open, or that led to a student, still needs its enquiry.
    sql`NOT EXISTS (
      SELECT 1 FROM admission_applications a
       WHERE a.tenant_id = enquiries.tenant_id
         AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id)
         AND (a.student_profile_id IS NOT NULL
              OR a.status::text NOT IN ${[...RETENTION_APPLICATION_STATUSES]})
    )`,
  );
}

/** Applications of the institute the period covers, that still hold personal data or documents. */
export function applicationsDue(
  period: DataRetention['nonAdmittedApplicationDays'],
  clock: RetentionClock,
) {
  if (period === null) return undefined;
  return and(
    inArray(admissionApplications.status, [...RETENTION_APPLICATION_STATUSES]),
    isNull(admissionApplications.studentProfileId),
    pastPeriod(admissionApplications.closedAt, sql`make_interval(days => ${period}::int)`, clock),
    sql`(${admissionApplications.formData} <> '{}'::jsonb
      OR ${admissionApplications.rejectionReason} IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM application_documents d
         WHERE d.application_id = admission_applications.id
           AND d.tenant_id = admission_applications.tenant_id
           AND (d.deleted_at IS NULL OR d.rejection_reason IS NOT NULL)
      ))`,
  );
}
