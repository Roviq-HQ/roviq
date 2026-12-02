import type {
  AbilityRule,
  CertificateApprovalRecord,
  CertificateApprovalStep,
  CertificateStatus,
  CertificateTemplateField,
  CertificateTemplateSnapshot,
  CertificateTemplateType,
  RoleStatus,
} from '@roviq/common-types';
import type { I18nContent, issuedCertificates } from '@roviq/database';

export type IssuedCertificateRow = typeof issuedCertificates.$inferSelect;

/** A certificate with its student's name; the student fields are null without a readable student. */
export type CertificateDetailsRow = IssuedCertificateRow & {
  studentFirstName: I18nContent | null;
  studentLastName: I18nContent | null;
  studentAdmissionNumber: string | null;
};

export interface CertificateTemplateRow {
  id: string;
  type: CertificateTemplateType;
  name: I18nContent;
  templateContent: string | null;
  fieldsSchema: { fields: CertificateTemplateField[] };
  approvalChain: CertificateApprovalStep[];
  /** A deactivated template still renders the certificates issued from it, but takes no new ones. */
  isActive: boolean;
  version: number;
  updatedAt: Date;
}

/** A template as a list shows it. */
export interface CertificateTemplateSummaryRow {
  id: string;
  type: CertificateTemplateType;
  name: I18nContent;
  isActive: boolean;
}

/** What Roviq knows about a student that a certificate may print; null where it knows nothing. */
export interface CertificateStudentRow {
  membershipId: string;
  admissionNumber: string;
  admissionDate: string;
  firstName: I18nContent | null;
  lastName: I18nContent | null;
  dateOfBirth: string | null;
  fatherName: string | null;
  motherName: string | null;
  /** The student's latest year: its class, section and roll number */
  academic: {
    academicYearId: string;
    academicYear: string;
    standardName: I18nContent | null;
    sectionName: I18nContent | null;
    rollNumber: string | null;
  } | null;
  attendance: { working: number; present: number };
}

export interface CreateIssuedCertificateData {
  templateId: string;
  studentProfileId: string | null;
  staffProfileId: string | null;
  serialNumber: string;
  status: CertificateStatus;
  certificateData: Record<string, unknown>;
  approvals: CertificateApprovalRecord[];
  templateSnapshot: CertificateTemplateSnapshot;
  purpose: string;
  actorId: string;
}

/** An institute admin cancels a certificate not yet issued, if it is still at `version`. */
export interface CancelCertificateData {
  id: string;
  version: number;
  fromStatus: CertificateStatus;
  reason: string;
  actorId: string;
}

/** A step decided: the certificate's new approvals and status, if it is still at `version`. */
export interface RecordCertificateDecisionData {
  id: string;
  version: number;
  fromStatus: CertificateStatus;
  status: CertificateStatus;
  approvals: CertificateApprovalRecord[];
  actorId: string;
}

export interface MarkCertificateIssuedData {
  id: string;
  /** The status the certificate must still have, so a decision in between is not skipped. */
  fromStatus: CertificateStatus;
  /** YYYY-MM-DD */
  issuedDate: string;
  actorId: string;
}

export interface CertificateListFilter {
  type?: CertificateTemplateType;
  status?: CertificateStatus;
  studentProfileId?: string;
}

/** What an editor writes to a template; the type is fixed when it is created. */
export interface CertificateTemplateWrite {
  name: I18nContent;
  templateContent: string;
  fields: CertificateTemplateField[];
  approvalChain: CertificateApprovalStep[];
}

export type TemplateWriteResult =
  | { kind: 'ok'; row: CertificateTemplateRow }
  | { kind: 'not_found' }
  | { kind: 'conflict' };

/** An institute role an approval step may name. */
export interface CertificateRoleRow {
  id: string;
  name: I18nContent;
  abilities: AbilityRule[];
  status: RoleStatus;
}
