import type { AppAbility, InstituteContext, UserIdentifierType } from '@roviq/common-types';

/** Without the encrypted value and its fingerprint: nothing outside the database needs them. */
export interface StudentIdentifierRecord {
  id: string;
  type: UserIdentifierType;
  valueMasked: string | null;
  valuePlain: string | null;
  isVerified: boolean;
  issuingAuthority: string | null;
  validFrom: string | null;
  validTo: string | null;
  updatedAt: Date;
}

export type StoredIdentifierValue =
  | {
      valueEncrypted: Buffer;
      keyVersion: number;
      valueHash: string;
      valueMasked: string;
      valuePlain: null;
    }
  | {
      valueEncrypted: null;
      keyVersion: null;
      valueHash: null;
      valueMasked: null;
      valuePlain: string;
    };

export interface SetIdentifierData {
  userId: string;
  type: UserIdentifierType;
  value: StoredIdentifierValue;
  /** Refused as `sensitive` when a live Aadhaar of the institute has this fingerprint. */
  refusedAadhaarHash: string | null;
  /** Refused as `sensitive` when a live APAAR of the institute is this number. */
  refusedApaar: string | null;
  /** Undefined leaves the stored one as it is. */
  issuingAuthority: string | null | undefined;
  validFrom: string | null | undefined;
  validTo: string | null | undefined;
}

export interface IdentifierStudent {
  /** The row an ability's conditions are checked against; the class is that of the active year. */
  row: {
    id: string;
    tenantId: string;
    userId: string;
    membershipId: string;
    sectionId: string | null;
    standardId: string | null;
    academicYearId: string | null;
  };
  /** The caller, or whoever acts as the caller, is this student or a guardian of this student. */
  callerIsFamily: boolean;
}

/** `duplicate`: another person of the institute, deleted or not, has the same Aadhaar or PAN. */
export type SetIdentifierResult =
  | { kind: 'ok'; row: StudentIdentifierRecord }
  | { kind: 'duplicate' | 'sensitive' | 'dates_reversed' };

export abstract class StudentIdentifierRepository {
  /** The student, when the ability's read rules cover them. */
  abstract findStudent(
    ctx: InstituteContext,
    studentProfileId: string,
    ability: AppAbility,
  ): Promise<IdentifierStudent | null>;
  /** The institute's numbers of one person, by type. */
  abstract list(ctx: InstituteContext, userId: string): Promise<StudentIdentifierRecord[]>;
  /** Replaces the live number of that type, or stores the first one; it is then unverified. */
  abstract set(ctx: InstituteContext, data: SetIdentifierData): Promise<SetIdentifierResult>;
  /** Clears the live number and keeps the row; whether there was one to remove. */
  abstract remove(
    ctx: InstituteContext,
    userId: string,
    type: UserIdentifierType,
  ): Promise<boolean>;
}
