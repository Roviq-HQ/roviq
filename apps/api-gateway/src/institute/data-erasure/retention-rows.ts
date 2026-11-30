import {
  type DataRetention,
  EnquiryStatus,
  ERASED_PHONE,
  ERASED_TEXT,
  RETENTION_APPLICATION_STATUSES,
  RETENTION_ENQUIRY_STATUSES,
} from '@roviq/common-types';
import { admissionApplications, enquiries } from '@roviq/database';
import { and, inArray, isNull, ne, or, type SQL, type SQLWrapper, sql } from 'drizzle-orm';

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

/** The personal columns hold something else than `ERASED_ENQUIRY`. */
export const enquiryHoldsPersonalData = sql`((${enquiries.studentName}, ${enquiries.parentName}, ${enquiries.parentPhone}) IS DISTINCT FROM (${ERASED_TEXT}, ${ERASED_TEXT}, ${ERASED_PHONE})
      OR num_nonnulls(${enquiries.dateOfBirth}, ${enquiries.parentEmail}, ${enquiries.referredBy}, ${enquiries.previousSchool}, ${enquiries.siblingAdmissionNo}, ${enquiries.specialNeeds}, ${enquiries.notes}) > 0)`;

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

/** `moment` plus `period` has been reached. A NULL moment, as in an open row, is never past. */
function pastPeriod(moment: SQLWrapper, period: SQL, { now, timezone }: RetentionClock): SQL {
  return sql`(${moment} AT TIME ZONE ${timezone}::text) + ${period} <= (${now.toISOString()}::timestamptz AT TIME ZONE ${timezone}::text)`;
}

/** Closed as lost or dropped, longer ago than the period. */
function closedLongAgo(months: DataRetention['closedEnquiryMonths'], clock: RetentionClock) {
  if (months === null) return undefined;
  return and(
    inArray(enquiries.status, [...RETENTION_ENQUIRY_STATUSES]),
    pastPeriod(enquiries.closedAt, sql`make_interval(months => ${months}::int)`, clock),
  );
}

/**
 * Every application of the enquiry ended without admission, longer ago than the period, and
 * nobody has worked on the enquiry since. A conversion leaves the enquiry in an open status, so
 * its own status says nothing. The job's own change of `updated_at` does not count: an erased
 * enquiry counts from its applications alone.
 */
function notAdmittedLongAgo(
  days: DataRetention['nonAdmittedApplicationDays'],
  clock: RetentionClock,
) {
  if (days === null) return undefined;
  const lastTouched = sql`GREATEST(
    max(a.closed_at),
    CASE WHEN enquiries.personal_data_erased_at IS NULL THEN enquiries.updated_at END
  )`;
  return and(
    ne(enquiries.status, EnquiryStatus.ENROLLED),
    sql`EXISTS (
      SELECT 1 FROM admission_applications a
       WHERE a.tenant_id = enquiries.tenant_id
         AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id)
      HAVING count(*) > 0
         AND ${pastPeriod(lastTouched, sql`make_interval(days => ${days}::int)`, clock)}
    )`,
    sql`(${enquiries.followUpDate} IS NULL
      OR ${enquiries.followUpDate} < (${clock.now.toISOString()}::timestamptz AT TIME ZONE ${clock.timezone}::text)::date)`,
  );
}

/**
 * Enquiries of the institute (row security) a period covers, that still hold personal data;
 * undefined when both periods are off. The correlated names are written out: drizzle drops them
 * in a statement on one table. Deleted rows count too, they hold the same data.
 */
export function enquiriesDue(retention: DataRetention, clock: RetentionClock) {
  const reason = or(
    closedLongAgo(retention.closedEnquiryMonths, clock),
    notAdmittedLongAgo(retention.nonAdmittedApplicationDays, clock),
  );
  if (!reason) return undefined;
  return and(
    reason,
    enquiryHoldsPersonalData,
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
