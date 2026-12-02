import { ErrorCode } from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';

/** Error codes the certificate mutations raise that the user can act on. */
const CERTIFICATE_ERROR_KEYS = {
  [ErrorCode.CERTIFICATE_TEMPLATE_NOT_FOUND]: 'templateNotFound',
  [ErrorCode.CERTIFICATE_TEMPLATE_INACTIVE]: 'templateInactive',
  [ErrorCode.CERTIFICATE_NOT_FOUND]: 'certificateNotFound',
  [ErrorCode.STUDENT_NOT_FOUND]: 'studentNotFound',
  [ErrorCode.INVALID_STATE_TRANSITION]: 'invalidState',
  [ErrorCode.VALIDATION_FAILED]: 'invalidInput',
  [ErrorCode.FORBIDDEN]: 'forbidden',
  [ErrorCode.CERTIFICATE_FIELD_REQUIRED]: 'fieldRequired',
  [ErrorCode.CERTIFICATE_TEMPLATE_FIELD_INVALID]: 'fieldInvalid',
  [ErrorCode.CERTIFICATE_APPROVAL_NOT_YOURS]: 'approvalNotYours',
  [ErrorCode.CONCURRENT_MODIFICATION]: 'concurrent',
  [ErrorCode.CERTIFICATE_FACT_MISSING]: 'factMissing',
  [ErrorCode.CERTIFICATE_SELF_APPROVAL]: 'selfApproval',
  [ErrorCode.CERTIFICATE_DECISION_NEEDS_OWN_SESSION]: 'needsOwnSession',
} as const;

type CertificateErrorKey = (typeof CERTIFICATE_ERROR_KEYS)[keyof typeof CERTIFICATE_ERROR_KEYS];

/** Translated description for a failed certificate request, by error code; never the server text. */
export function certificateErrorCopy(
  t: (key: `other.errors.${CertificateErrorKey | 'generic'}`) => string,
  err: unknown,
): string {
  const code = extractGraphQLErrorCode(err);
  const key = Object.entries(CERTIFICATE_ERROR_KEYS).find(([known]) => known === code)?.[1];
  return t(`other.errors.${key ?? 'generic'}`);
}
