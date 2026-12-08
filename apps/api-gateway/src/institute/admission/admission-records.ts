import type { admissionApplications, enquiries } from '@roviq/database';
import type { InferSelectModel } from 'drizzle-orm';
import type { ApplicationModel } from './models/application.model.ts';
import type { EnquiryModel } from './models/enquiry.model.ts';

/** What `toEnquiryModel` reads. */
export const ENQUIRY_COLUMNS = [
  'id',
  'createdBy',
  'tenantId',
  'enquiryNumber',
  'studentName',
  'dateOfBirth',
  'gender',
  'classRequested',
  'academicYearId',
  'parentName',
  'parentPhone',
  'parentEmail',
  'parentRelation',
  'source',
  'referredBy',
  'assignedTo',
  'previousSchool',
  'previousBoard',
  'siblingInSchool',
  'siblingAdmissionNo',
  'specialNeeds',
  'notes',
  'status',
  'followUpDate',
  'lastContactedAt',
  'convertedToApplicationId',
  'createdAt',
  'updatedAt',
] as const;

type EnquiryRow = Pick<InferSelectModel<typeof enquiries>, (typeof ENQUIRY_COLUMNS)[number]>;

/** What `toApplicationModel` reads. */
export const APPLICATION_COLUMNS = [
  'id',
  'createdBy',
  'tenantId',
  'enquiryId',
  'academicYearId',
  'standardId',
  'sectionId',
  'formData',
  'status',
  'isRteApplication',
  'testScore',
  'interviewScore',
  'meritRank',
  'rteLotteryRank',
  'offeredAt',
  'offerExpiresAt',
  'offerAcceptedAt',
  'rejectionReason',
  'rejectedAt',
  'studentProfileId',
  'version',
  'createdAt',
  'updatedAt',
] as const;

type ApplicationRow = Pick<
  InferSelectModel<typeof admissionApplications>,
  (typeof APPLICATION_COLUMNS)[number]
>;

export function toEnquiryModel(row: EnquiryRow): EnquiryModel & { createdBy: string } {
  return {
    id: row.id,
    createdBy: row.createdBy,
    tenantId: row.tenantId,
    enquiryNumber: row.enquiryNumber,
    studentName: row.studentName,
    dateOfBirth: row.dateOfBirth,
    gender: row.gender,
    classRequested: row.classRequested,
    academicYearId: row.academicYearId,
    parentName: row.parentName,
    parentPhone: row.parentPhone,
    parentEmail: row.parentEmail,
    parentRelation: row.parentRelation,
    source: row.source,
    referredBy: row.referredBy,
    assignedTo: row.assignedTo,
    previousSchool: row.previousSchool,
    previousBoard: row.previousBoard,
    siblingInSchool: row.siblingInSchool ?? false,
    siblingAdmissionNo: row.siblingAdmissionNo,
    specialNeeds: row.specialNeeds,
    notes: row.notes,
    status: row.status,
    followUpDate: row.followUpDate,
    lastContactedAt: row.lastContactedAt,
    convertedToApplicationId: row.convertedToApplicationId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toApplicationModel(row: ApplicationRow): ApplicationModel & { createdBy: string } {
  return {
    id: row.id,
    createdBy: row.createdBy,
    tenantId: row.tenantId,
    enquiryId: row.enquiryId,
    academicYearId: row.academicYearId,
    standardId: row.standardId,
    sectionId: row.sectionId,
    formData: row.formData,
    status: row.status,
    isRteApplication: row.isRteApplication,
    testScore: row.testScore,
    interviewScore: row.interviewScore,
    meritRank: row.meritRank,
    rteLotteryRank: row.rteLotteryRank,
    offeredAt: row.offeredAt,
    offerExpiresAt: row.offerExpiresAt,
    offerAcceptedAt: row.offerAcceptedAt,
    rejectionReason: row.rejectionReason,
    rejectedAt: row.rejectedAt,
    studentProfileId: row.studentProfileId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
