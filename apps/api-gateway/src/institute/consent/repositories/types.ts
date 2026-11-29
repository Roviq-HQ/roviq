import type { ConsentPurpose, ConsentVerificationMethod } from '@roviq/common-types';

export interface ConsentRecordRow {
  id: string;
  purpose: ConsentPurpose;
  isGranted: boolean;
  grantedAt: Date | null;
  withdrawnAt: Date | null;
  verificationMethod: ConsentVerificationMethod | null;
  privacyNoticeId: string;
  createdAt: Date;
}

export interface ConsentWriteData {
  tenantId: string;
  guardianProfileId: string;
  studentProfileId: string;
  purpose: ConsentPurpose;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface ConsentGrantData extends ConsentWriteData {
  verificationMethod: ConsentVerificationMethod | null;
  /** The notice the guardian was shown. */
  privacyNoticeId: string;
}

/** Latest consent row per purpose (and student), as the raw SQL returns it. */
export type LatestConsentRow = {
  student_profile_id: string;
  purpose: ConsentPurpose;
  is_granted: boolean;
  created_at: Date;
};
