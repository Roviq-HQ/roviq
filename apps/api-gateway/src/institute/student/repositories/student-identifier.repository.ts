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
  | { valueEncrypted: Buffer; valueHash: string; valueMasked: string; valuePlain: null }
  | { valueEncrypted: null; valueHash: null; valueMasked: null; valuePlain: string };

export interface SetIdentifierData {
  userId: string;
  type: UserIdentifierType;
  value: StoredIdentifierValue;
  issuingAuthority: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export interface IdentifierStudent {
  userId: string;
  /** The caller is this student or a guardian of this student. */
  callerIsFamily: boolean;
}

/** `duplicate`: another person of the institute has the same Aadhaar or PAN. */
export type SetIdentifierResult =
  | { kind: 'ok'; row: StudentIdentifierRecord }
  | { kind: 'duplicate' };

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
  /** Whether there was a live number to remove. */
  abstract remove(
    ctx: InstituteContext,
    userId: string,
    type: UserIdentifierType,
  ): Promise<boolean>;
}
