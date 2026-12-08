import type { CertificateStatus } from '../enums/admission.ts';
import { defineStateMachine } from '../state-machine.ts';

// A certificate from a template with no approval chain starts as DRAFT, one with a chain as
// PENDING_APPROVAL and stays there until its last step approves. A rejection cancels it.
export const CERTIFICATE_STATE_MACHINE = defineStateMachine<CertificateStatus>('Certificate', {
  DRAFT: ['ISSUED', 'CANCELLED'],
  PENDING_APPROVAL: ['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'],
  APPROVED: ['ISSUED', 'CANCELLED'],
  ISSUED: [],
  CANCELLED: [],
});
