import type { AcademicStatus, AppAbility, UserDocumentType } from '@roviq/common-types';
import type { DeleteProfileResult } from '../../../auth/membership-lifecycle.ts';
import type { TenantUserProfileFields } from '../../../auth/tenant-user-profile.ts';
import type { AdmitStudentData, AdmitStudentResult } from './admit-student.ts';
import type { AdmitWithGuardianResult } from './admit-with-guardian.ts';
import type {
  AdmissionClassData,
  AdmissionClassResult,
  AdmittedGuardianData,
  DeletedStudentRecord,
  FileRecord,
  NewStudentDocumentData,
  ProfileWriteResult,
  RestoreStudentResult,
  StudentStatusRecord,
  UserDocumentRecord,
} from './types.ts';

export abstract class StudentRepository {
  /** Reads the year, class and section under the institute and checks they belong together. */
  abstract checkAdmissionClass(
    tenantId: string,
    data: AdmissionClassData,
  ): Promise<AdmissionClassResult>;
  /**
   * Membership, the institute's profile copy, student profile with its admission number, and
   * enrolment, in one transaction: nothing is written unless all of it is.
   */
  abstract admit(data: AdmitStudentData): Promise<AdmitStudentResult>;
  /** `admit`, with the student's guardian and their link in the same transaction. */
  abstract admitWithGuardian(
    data: AdmitStudentData,
    guardian: AdmittedGuardianData,
  ): Promise<AdmitWithGuardianResult>;

  /** The student's user id, when the ability's read rules cover the student. */
  abstract findReadableUserId(
    tenantId: string,
    studentProfileId: string,
    ability: AppAbility,
  ): Promise<string | null>;
  /**
   * Marks the files READY, makes them the institute's, inserts the document and links them, in one
   * transaction.
   */
  abstract createDocument(
    data: NewStudentDocumentData,
  ): Promise<{ document: UserDocumentRecord; files: FileRecord[] }>;
  /** The document's type, when it belongs to a student the ability may read. */
  abstract findReadableDocumentType(
    tenantId: string,
    documentId: string,
    ability: AppAbility,
  ): Promise<UserDocumentType | null>;
  /** False when the document was already gone. */
  abstract removeDocument(tenantId: string, documentId: string, actorId: string): Promise<boolean>;

  abstract findProfileIdByMembership(
    tenantId: string,
    membershipId: string,
  ): Promise<string | null>;
  abstract findStatus(tenantId: string, id: string): Promise<StudentStatusRecord | null>;
  abstract exists(tenantId: string, id: string): Promise<boolean>;
  /**
   * Optimistic: null when no live row has `expectedVersion`. A change of `academicStatus` locks
   * the student's sections first and reports how each one's strength moved.
   */
  abstract updateProfile(
    tenantId: string,
    id: string,
    expectedVersion: number,
    updates: Record<string, unknown>,
  ): Promise<ProfileWriteResult | null>;
  /** Null when the student is gone. Reports each section's strength as `updateProfile` does. */
  abstract setStatus(
    tenantId: string,
    id: string,
    updates: Record<string, unknown> & { academicStatus: AcademicStatus },
  ): Promise<ProfileWriteResult | null>;
  /** Changes the institute's profile copy of the student; nothing when the student is gone. */
  abstract updateTenantProfile(
    tenantId: string,
    id: string,
    actorId: string,
    changes: Partial<TenantUserProfileFields>,
  ): Promise<void>;
  /** Whether the student sits in the active year with a status not in `leftStatuses`. */
  abstract hasActiveEnrollment(
    tenantId: string,
    id: string,
    leftStatuses: AcademicStatus[],
  ): Promise<boolean>;
  /** Deletes the student and, when it was their last profile, ends their membership. */
  abstract softDelete(tenantId: string, id: string, actorId: string): Promise<DeleteProfileResult>;
  abstract listDeleted(tenantId: string): Promise<DeletedStudentRecord[]>;
  abstract restore(tenantId: string, id: string, actorId: string): Promise<RestoreStudentResult>;
}
