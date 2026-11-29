import type {
  ConsentGrantData,
  ConsentRecordRow,
  ConsentWriteData,
  LatestConsentRow,
} from './types';

export abstract class ConsentRepository {
  /** The caller's guardian profile id in this institute, or null when the membership is no guardian. */
  abstract findGuardianProfileId(tenantId: string, membershipId: string): Promise<string | null>;
  abstract isGuardianLinkedToStudent(
    tenantId: string,
    guardianProfileId: string,
    studentProfileId: string,
  ): Promise<boolean>;
  /** Null, and nothing written, when the notice is not an active notice of the institute. */
  abstract insertGrant(data: ConsentGrantData): Promise<ConsentRecordRow | null>;
  /**
   * Keeps the notice of the consent being withdrawn, or the active English notice when there was
   * none. Null, and nothing written, when the institute has neither.
   */
  abstract insertWithdrawal(data: ConsentWriteData): Promise<ConsentRecordRow | null>;
  abstract hasActivePrivacyNotice(tenantId: string): Promise<boolean>;
  /** Latest consent row per purpose for one student. */
  abstract latestForStudent(
    tenantId: string,
    studentProfileId: string,
  ): Promise<LatestConsentRow[]>;
  /** Latest consent row per (student, purpose) given by one guardian. */
  abstract latestForGuardian(
    tenantId: string,
    guardianProfileId: string,
  ): Promise<LatestConsentRow[]>;
}
