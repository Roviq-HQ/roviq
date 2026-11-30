import { z } from 'zod';
import type { ErasureStudentState } from '../enums/data-erasure';
import type { AcademicStatus, UserDocumentType, UserIdentifierType } from '../enums/user-profile';

/** Days an institute has to answer an erasure request, counted from the moment it is recorded. */
export const ERASURE_RESPONSE_DAYS = 90;
export const ERASURE_NOTE_MAX_LENGTH = 1000;
export const ERASURE_REJECTION_REASON_LENGTH = { min: 10, max: 500 } as const;

/** What an institute chooses to erase or keep, one row per kind of data. The order is the screen's. */
export const ERASURE_ROW_KEYS = [
  // The photo in the institute's records and photo documents
  'PHOTO',
  // Scans of the Aadhaar card
  'AADHAAR_CARD_SCAN',
  // Aadhaar, PAN, passport, voter id and family id numbers, removed ones too
  'OPTIONAL_IDENTITY_NUMBERS',
  // Allergies, conditions, medications
  'MEDICAL_NOTES',
  'BLOOD_GROUP_MOTHER_TONGUE',
  // Uploaded documents, but the birth certificate and the incoming transfer certificate
  'OTHER_DOCUMENTS',
  'ADDRESSES',
  // Reasons and attachments of the student's leaves
  'LEAVE_REASONS',
  // In-app notifications to the student
  'NOTIFICATIONS',
  // The enquiry and the application that led to admission
  'ENQUIRY_AND_APPLICATION',
  // Occupation, organisation, designation, income, education of the guardians
  'GUARDIAN_DETAILS',
] as const;

export type ErasureRowKey = (typeof ERASURE_ROW_KEYS)[number];

export const ErasureRowKey = Object.fromEntries(ERASURE_ROW_KEYS.map((v) => [v, v])) as {
  readonly [K in ErasureRowKey]: K;
};

/** Data no institute can choose to erase here. Shown with its reason as "Always kept". */
export const ERASURE_KEPT_KEYS = [
  'REGISTER_IDENTITY',
  'REGISTER_ADMISSION',
  'REGISTER_PARENTS',
  'REGISTER_EVIDENCE',
  'ACADEMIC_RECORD',
  'ISSUED_CERTIFICATES',
  'BOARD_NUMBERS',
  'CONSENT_HISTORY',
  'PRIVACY_CONCERNS',
  'LOGS',
  'SIGN_IN_ACCOUNT',
  'SHARED_RECORDS',
] as const;

export type ErasureKeptKey = (typeof ERASURE_KEPT_KEYS)[number];

export const ErasureKeptKey = Object.fromEntries(ERASURE_KEPT_KEYS.map((v) => [v, v])) as {
  readonly [K in ErasureKeptKey]: K;
};

export interface ErasureRowChoice {
  /** Erase it while the student studies here. */
  enrolled: boolean;
  /** Erase it after the student has left. */
  left: boolean;
}

export type ErasureRows = Record<ErasureRowKey, ErasureRowChoice>;

const ALWAYS: ErasureRowChoice = { enrolled: true, left: true };
const AFTER_LEAVING: ErasureRowChoice = { enrolled: false, left: true };

/** Shown below the institute's own choice; nothing is in force until the institute saves one. */
export const RECOMMENDED_ERASURE_ROWS: ErasureRows = {
  PHOTO: ALWAYS,
  AADHAAR_CARD_SCAN: ALWAYS,
  OPTIONAL_IDENTITY_NUMBERS: ALWAYS,
  MEDICAL_NOTES: ALWAYS,
  BLOOD_GROUP_MOTHER_TONGUE: ALWAYS,
  OTHER_DOCUMENTS: AFTER_LEAVING,
  ADDRESSES: AFTER_LEAVING,
  LEAVE_REASONS: AFTER_LEAVING,
  NOTIFICATIONS: AFTER_LEAVING,
  ENQUIRY_AND_APPLICATION: AFTER_LEAVING,
  GUARDIAN_DETAILS: AFTER_LEAVING,
};

const choice = z
  .strictObject({ enrolled: z.boolean(), left: z.boolean() })
  .refine(({ enrolled, left }) => left || !enrolled, {
    message: 'What may go while the student studies here may go after leaving',
  });

/** Exactly the catalog's rows. */
export const erasureRowsSchema = z.strictObject(
  Object.fromEntries(ERASURE_ROW_KEYS.map((key) => [key, choice])) as Record<
    ErasureRowKey,
    typeof choice
  >,
);

/** `institute_configs.erasure_policy`; a column of NULL is "not set up". */
export const erasurePolicySchema = z.strictObject({
  /** 1 on the first save, one more on each. */
  version: z.number().int().min(1),
  rows: erasureRowsSchema,
  savedAt: z.iso.datetime(),
  savedByMembershipId: z.uuid(),
});

export type ErasurePolicy = z.infer<typeof erasurePolicySchema>;

/** The rows ticked for a student in this state, in the catalog's order. */
export function erasureItemsFor(rows: ErasureRows, state: ErasureStudentState): ErasureRowKey[] {
  return ERASURE_ROW_KEYS.filter((key) =>
    state === 'ENROLLED' ? rows[key].enrolled : rows[key].left,
  );
}

/** Whether a student of this status still studies at the institute. */
export const ERASURE_STATE_OF_STATUS: { readonly [S in AcademicStatus]: ErasureStudentState } = {
  ENROLLED: 'ENROLLED',
  PROMOTED: 'ENROLLED',
  DETAINED: 'ENROLLED',
  SUSPENDED: 'ENROLLED',
  RE_ENROLLED: 'ENROLLED',
  GRADUATED: 'LEFT',
  TRANSFERRED_OUT: 'LEFT',
  DROPPED_OUT: 'LEFT',
  WITHDRAWN: 'LEFT',
  EXPELLED: 'LEFT',
  PASSOUT: 'LEFT',
};

/** Every document type is decided: erased with a row, or kept as evidence of a register entry. */
export const ERASURE_ROW_OF_DOCUMENT: {
  readonly [T in UserDocumentType]: Extract<
    ErasureRowKey,
    'PHOTO' | 'AADHAAR_CARD_SCAN' | 'OTHER_DOCUMENTS'
  > | null;
} = {
  BIRTH_CERTIFICATE: null,
  TC_INCOMING: null,
  AADHAAR_CARD: 'AADHAAR_CARD_SCAN',
  PASSPORT_PHOTO: 'PHOTO',
  FAMILY_PHOTO: 'PHOTO',
  REPORT_CARD: 'OTHER_DOCUMENTS',
  CASTE_CERTIFICATE: 'OTHER_DOCUMENTS',
  INCOME_CERTIFICATE: 'OTHER_DOCUMENTS',
  EWS_CERTIFICATE: 'OTHER_DOCUMENTS',
  MEDICAL_CERTIFICATE: 'OTHER_DOCUMENTS',
  DISABILITY_CERTIFICATE: 'OTHER_DOCUMENTS',
  ADDRESS_PROOF: 'OTHER_DOCUMENTS',
  BPL_CARD: 'OTHER_DOCUMENTS',
  TRANSFER_ORDER: 'OTHER_DOCUMENTS',
  NOC: 'OTHER_DOCUMENTS',
  AFFIDAVIT: 'OTHER_DOCUMENTS',
  OTHER: 'OTHER_DOCUMENTS',
};

/** Every identity number type is decided: erased on request, or kept as a board or education number. */
export const ERASURE_ERASES_IDENTIFIER: { readonly [T in UserIdentifierType]: boolean } = {
  AADHAAR: true,
  PAN: true,
  PASSPORT: true,
  VOTER_ID: true,
  PARIVAR_PEHCHAN_PATRA: true,
  JAN_AADHAAR: true,
  APAAR: false,
  PEN: false,
  CBSE_REGISTRATION: false,
  BSEH_ENROLLMENT: false,
  SHALA_DARPAN_ID: false,
  MIGRATION_CERTIFICATE: false,
};

/** Why rows of a ticked kind were kept. */
export const ERASURE_KEEP_REASONS = [
  // Not ticked in the institute's setup
  'SETUP',
  // The row also belongs to another record of the same person
  'SHARED',
  // The guardian has another child who studies here
  'OTHER_CHILD',
] as const;

export type ErasureKeepReason = (typeof ERASURE_KEEP_REASONS)[number];

export const ErasureKeepReason = Object.fromEntries(ERASURE_KEEP_REASONS.map((v) => [v, v])) as {
  readonly [K in ErasureKeepReason]: K;
};

/** Counts and keys only, never a value. */
export interface ErasureReportItem {
  key: ErasureRowKey;
  erased: number;
  kept: number;
  reason: ErasureKeepReason | null;
}

export interface ErasureReport {
  items: ErasureReportItem[];
  filesRemoved: number;
}

/** The tables each choosable row erases from. `user_documents` and its files belong to three rows. */
export const ERASURE_ROW_TABLES: { readonly [K in ErasureRowKey]: readonly string[] } = {
  PHOTO: [
    'tenant_user_profiles',
    'user_documents',
    'user_document_files',
    'application_documents',
    'application_document_files',
  ],
  AADHAAR_CARD_SCAN: [
    'user_documents',
    'user_document_files',
    'application_documents',
    'application_document_files',
  ],
  OPTIONAL_IDENTITY_NUMBERS: ['user_identifiers'],
  MEDICAL_NOTES: ['student_profiles'],
  BLOOD_GROUP_MOTHER_TONGUE: ['tenant_user_profiles'],
  OTHER_DOCUMENTS: ['user_documents', 'user_document_files'],
  ADDRESSES: ['user_addresses'],
  LEAVE_REASONS: ['leaves', 'leave_files'],
  NOTIFICATIONS: ['notifications'],
  ENQUIRY_AND_APPLICATION: [
    'enquiries',
    'admission_applications',
    'application_documents',
    'application_document_files',
  ],
  GUARDIAN_DETAILS: ['guardian_profiles'],
};

/** The tables behind each "Always kept" row. */
export const ERASURE_KEPT_TABLES: { readonly [K in ErasureKeptKey]: readonly string[] } = {
  REGISTER_IDENTITY: ['tenant_user_profiles'],
  REGISTER_ADMISSION: ['student_profiles'],
  REGISTER_PARENTS: ['guardian_profiles', 'student_guardian_links'],
  REGISTER_EVIDENCE: ['user_documents', 'user_document_files'],
  ACADEMIC_RECORD: [
    'student_academics',
    'attendance_entries',
    'exam_marks',
    'exam_topic_assessments',
    'co_scholastic_assessments',
    'report_card_instances',
    'group_members',
  ],
  ISSUED_CERTIFICATES: ['tc_register', 'issued_certificates'],
  BOARD_NUMBERS: ['user_identifiers'],
  CONSENT_HISTORY: ['consent_records'],
  PRIVACY_CONCERNS: ['grievances', 'data_erasure_requests'],
  LOGS: ['audit_logs', 'auth_events', 'notification_deliveries', 'impersonation_sessions'],
  SIGN_IN_ACCOUNT: ['users', 'phone_numbers', 'memberships', 'user_profiles'],
  SHARED_RECORDS: ['user_documents', 'user_addresses', 'tenant_user_profiles', 'user_identifiers'],
};
