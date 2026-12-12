import { BusinessException, ErrorCode } from '@roviq/common-types';

/** Error codes thrown by the billing services. All live in the shared `ErrorCode` registry. */
export type BillingErrorCode = Extract<
  ErrorCode,
  | 'BAD_REQUEST'
  | 'PLAN_NOT_FOUND'
  | 'SUBSCRIPTION_NOT_FOUND'
  | 'INVOICE_NOT_FOUND'
  | 'PAYMENT_NOT_FOUND'
  | 'GATEWAY_CONFIG_NOT_FOUND'
  | 'INSTITUTE_NOT_FOUND'
  | 'PLAN_HAS_HISTORY'
  | 'PLAN_ALREADY_ARCHIVED'
  | 'PLAN_NOT_ARCHIVED'
  | 'PLAN_NOT_ACTIVE'
  | 'GATEWAY_CONFIG_IN_USE'
  | 'PLAN_CODE_DUPLICATE'
  | 'SUBSCRIPTION_ALREADY_ACTIVE'
  | 'SUBSCRIPTION_TERMINAL'
  | 'INVOICE_ALREADY_PAID'
  | 'INVOICE_NOT_PAYABLE'
  | 'INVOICE_PERIOD_ALREADY_BILLED'
  | 'TEST_INSTITUTE_NOT_BILLED'
  | 'PAYMENT_VERIFICATION_FAILED'
  | 'PAYMENT_GATEWAY_NOT_CONFIGURED'
  | 'GATEWAY_ERROR'
  | 'REFUND_EXCEEDS_PAID'
  | 'CONCURRENT_MODIFICATION'
  | 'UTR_INVALID'
  | 'UTR_ALREADY_SUBMITTED'
  | 'PAYER_CONTACT_MISSING'
  | 'COLLECTOR_NOT_FOUND'
>;

export function billingError(code: BillingErrorCode, message: string): never {
  throw new BusinessException(ErrorCode[code], message);
}

/** A test institute (`institutes.is_demo`) is never charged: it may hold only a free plan. */
export function testInstituteNotBilled(): never {
  billingError(
    'TEST_INSTITUTE_NOT_BILLED',
    'A test institute is never billed: it can have a free plan only, and no invoice',
  );
}
