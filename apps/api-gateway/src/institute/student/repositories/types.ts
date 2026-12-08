import type {
  AcademicStatus,
  AcademicYearStatus,
  FilePurpose,
  GuardianRelationship,
  PromotionStatus,
  RollNumberOrder,
  UserDocumentType,
} from '@roviq/common-types';
import type {
  I18nContent,
  SectionStrengthNorms,
  studentProfiles,
  userDocuments,
} from '@roviq/database';
import type { TenantUserProfileFields } from '../../../auth/tenant-user-profile.ts';
import type { FileRecord } from '../../../files/repositories/types.ts';
import type { CreateGuardianProfileData } from '../../guardian/repositories/types.ts';

export type { SectionStrengthNorms };

type StudentProfileInsert = typeof studentProfiles.$inferInsert;

export type NewStudentProfileData = Required<
  Pick<
    StudentProfileInsert,
    | 'userId'
    | 'membershipId'
    | 'admissionDate'
    | 'admissionClass'
    | 'admissionType'
    | 'academicStatus'
    | 'socialCategory'
    | 'caste'
    | 'isMinority'
    | 'minorityType'
    | 'isBpl'
    | 'isCwsn'
    | 'cwsnType'
    | 'isRteAdmitted'
    | 'rteCertificate'
    | 'previousSchoolName'
    | 'previousSchoolBoard'
    | 'previousSchoolUdise'
    | 'incomingTcNumber'
    | 'incomingTcDate'
  >
> & {
  /** Picks the admission-number series. */
  standardId: string;
  actorId: string;
};

/** The year, class and section a new student is admitted to. */
export interface AdmissionClassData {
  academicYearId: string;
  standardId: string;
  sectionId: string;
}

export type AdmissionClassResult = { kind: 'year_not_found' } | ClassLookupFailure | { kind: 'ok' };

export interface StudentStatusRecord {
  academicStatus: AcademicStatus;
  tcIssued: boolean;
}

export type UserDocumentRecord = typeof userDocuments.$inferSelect;

export interface NewStudentDocumentData {
  tenantId: string;
  userId: string;
  actorId: string;
  type: UserDocumentType;
  description: string | null;
  referenceNumber: string | null;
  fileIds: string[];
  filePurpose: FilePurpose;
}

export interface DeletedStudentRecord {
  id: string;
  firstName: I18nContent;
  lastName: I18nContent | null;
  identifier: string;
  deletedAt: Date;
}

export type RestoreStudentResult =
  | { kind: 'not_found' }
  /** The membership has full control and the caller has not. */
  | { kind: 'needs_full_control' }
  | { kind: 'admission_number_taken'; admissionNumber: string }
  | { kind: 'restored' };

// ── Student academics ─────────────────────────────────────

export interface StudentAcademicHistoryRecord {
  id: string;
  studentProfileId: string;
  academicYearId: string;
  academicYearLabel: string;
  isCurrentYear: boolean;
  standardId: string;
  standardName: Record<string, string> | null;
  sectionId: string;
  sectionName: Record<string, string> | null;
  rollNumber: string | null;
  promotionStatus: PromotionStatus | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnrolTargetData {
  studentProfileId: string;
  academicYearId: string;
  standardId: string;
  sectionId: string;
}

export type ClassLookupFailure = { kind: 'standard_not_found' } | { kind: 'section_not_found' };

export type EnrolTargetResult =
  | { kind: 'student_not_found' }
  | { kind: 'year_not_found' }
  | ClassLookupFailure
  | { kind: 'ok' };

export interface SectionCapacityRecord {
  section: { currentStrength: number; capacity: number | null };
  /** Null when the institute has no config row or no norms in it. */
  norms: SectionStrengthNorms | null;
}

/** A section's ENROLLED count before and after one placement, read under the section lock. */
export interface SectionStrengthChange {
  sectionId: string;
  before: number;
  after: number;
  norms: SectionStrengthNorms | null;
}

/** A write to a student profile. */
export interface ProfileWriteResult {
  /** One per section of the student, when the write changed the status; otherwise empty. */
  strength: SectionStrengthChange[];
}

export type PlacementResult =
  /** The section was deleted after the caller's checks. */
  | { kind: 'section_not_found' }
  /** The student already has a live year record in that year. */
  | { kind: 'already_enrolled' }
  | { kind: 'ok'; id: string; strength: SectionStrengthChange };

export interface ClassChangeRecord {
  id: string;
  studentProfileId: string;
  academicYearId: string;
  standardId: string;
  sectionId: string;
}

export interface PreviousYearResultRecord {
  id: string;
  promotionStatus: PromotionStatus | null;
  numericOrder: number;
}

export interface PreviousYearResultUpdate {
  promotionStatus: PromotionStatus;
  promotedToStandardId: string | null;
}

/** Rules the service applies inside the class-change transaction; each may throw to roll back. */
/**
 * Applied to the target section under its lock: throws when the placement is refused, else returns
 * the reason to keep with it (null when the section had room).
 */
export type CapacityRule = (capacity: SectionCapacityRecord) => string | null;

export interface ClassChangeRules {
  assertPlacementChanges(row: ClassChangeRecord): void;
  capacityOverride: CapacityRule;
  /** Null leaves last year's result as it is. */
  previousYearResult(
    previous: PreviousYearResultRecord,
    newStandard: { id: string; numericOrder: number },
  ): PreviousYearResultUpdate | null;
}

export interface ChangeClassData {
  studentAcademicId: string;
  standardId: string;
  sectionId: string;
  actorId: string;
}

export type ChangeClassResult =
  | { kind: 'academic_not_found' }
  | ClassLookupFailure
  | { kind: 'ok'; row: ClassChangeRecord; strength: SectionStrengthChange };

export interface ChangeSectionData {
  studentAcademicId: string;
  sectionId: string;
  actorId: string;
}

export type ChangeSectionResult =
  | { kind: 'academic_not_found' }
  | ClassLookupFailure
  | { kind: 'ok'; row: ClassChangeRecord; strength: SectionStrengthChange };

export interface RemovedPlacementRecord {
  id: string;
  studentProfileId: string;
  academicYearId: string;
  sectionId: string;
  membershipId: string;
}

export type RemoveFromYearResult =
  | { kind: 'not_found' }
  | { kind: 'has_records' }
  | { kind: 'removed'; row: RemovedPlacementRecord };

export interface PromotionDecisionData {
  ids: string[];
  status: PromotionStatus;
  /** Every result but PROMOTED forgets the target standard. */
  clearPromotedTo: boolean;
  actorId: string;
}

/** `locked`: a selected record is TRANSFERRED, a result only the transfer certificate sets. */
export type PromotionDecisionResult =
  | { kind: 'not_found' }
  | { kind: 'locked' }
  | { kind: 'ok'; updated: number };

// ── Roll numbers ──────────────────────────────────────────

/** Where a roll number is written, read under the caller's institute before the write. */
export interface RollNumberPlace {
  sectionId: string;
  standardId: string;
  academicYearId: string;
  academicYearStatus: AcademicYearStatus;
  /** The student whose number changes; null when the whole section is renumbered. */
  student: { id: string; userId: string; membershipId: string } | null;
}

/** Applied inside the transaction before anything is written; throws to refuse. */
export interface RollNumberRules {
  assertMayChange(place: RollNumberPlace): void;
}

export interface RenumberSectionData {
  sectionId: string;
  academicYearId: string;
  order: RollNumberOrder;
  actorId: string;
}

/** `taken`: a write outside the section lock gave a number away meanwhile (the unique index). */
export type RenumberSectionResult =
  | { kind: 'year_not_found' }
  | { kind: 'section_not_found' }
  | { kind: 'taken' }
  | { kind: 'ok'; numbered: number };

export interface UpdateRollNumberData {
  studentAcademicId: string;
  /** Trimmed and checked; null removes the number. */
  rollNumber: string | null;
  version: number;
  actorId: string;
}

export type UpdateRollNumberResult =
  | { kind: 'not_found' }
  | { kind: 'version_mismatch' }
  /** Null holder: the number was given away by a write that committed after the check. */
  | { kind: 'taken'; holderStudentProfileId: string | null }
  | { kind: 'ok'; record: StudentAcademicHistoryRecord };

export type { FileRecord };

/** The guardian a student is admitted with: one already in the institute, or a new person. */
export type AdmittedGuardianData = {
  relationship: GuardianRelationship;
  isPrimaryContact: boolean;
} & (
  | { kind: 'existing'; guardianProfileId: string }
  | ({
      kind: 'new';
      /** A new account, made just before; it has no membership yet. */
      userId: string;
      profile: TenantUserProfileFields;
    } & Pick<CreateGuardianProfileData, 'occupation' | 'organization' | 'educationLevel'>)
);
