import { z } from 'zod';
import { AdmissionApplicationStatus, EnquiryStatus } from './enums/admission.ts';

/**
 * Bounds of the two retention periods an institute may set. The lower bounds are the
 * safety: a typing mistake cannot set a period short enough to erase data still in use.
 * `institute_configs` holds the same bounds as a CHECK.
 */
export const CLOSED_ENQUIRY_RETENTION_MONTHS = { min: 6, max: 120 } as const;
export const NON_ADMITTED_APPLICATION_RETENTION_DAYS = { min: 90, max: 3650 } as const;

/**
 * Enquiry statuses that ended without admission. `ENROLLED` is not one of them: that
 * enquiry led to a student and belongs to the student's record.
 */
export const RETENTION_ENQUIRY_STATUSES = [EnquiryStatus.LOST, EnquiryStatus.DROPPED] as const;

/** Application statuses that ended without admission. None of them has a way out. */
export const RETENTION_APPLICATION_STATUSES = [
  AdmissionApplicationStatus.REJECTED,
  AdmissionApplicationStatus.WITHDRAWN,
  AdmissionApplicationStatus.EXPIRED,
] as const;

/** What an erased name column holds; the column does not allow NULL. */
export const ERASED_TEXT = '[erased]';
/** What an erased phone column holds: no number anybody has. */
export const ERASED_PHONE = '0000000000';

const period = (bounds: { min: number; max: number }) =>
  z.number().int().min(bounds.min).max(bounds.max).nullable();

/**
 * `institute_configs.data_retention`: how long the institute keeps what did not lead to an
 * admission. A period of null is off; a column of NULL is both off. Nothing is erased
 * automatically until an institute sets a period.
 */
export const dataRetentionSchema = z.strictObject({
  /** Calendar months, in the institute's time zone, after an enquiry was closed. */
  closedEnquiryMonths: period(CLOSED_ENQUIRY_RETENTION_MONTHS),
  /** Days after an application was rejected, withdrawn or expired. */
  nonAdmittedApplicationDays: period(NON_ADMITTED_APPLICATION_RETENTION_DAYS),
});

export type DataRetention = z.infer<typeof dataRetentionSchema>;

export const DATA_RETENTION_OFF: DataRetention = {
  closedEnquiryMonths: null,
  nonAdmittedApplicationDays: null,
};
