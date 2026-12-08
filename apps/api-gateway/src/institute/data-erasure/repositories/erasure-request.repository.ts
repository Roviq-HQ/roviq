import type { InstituteReadAccess } from '@roviq/casl';

import type {
  CreateErasureRequestData,
  CreateErasureRequestResult,
  ErasureApprovalExpectation,
  ErasureApprovalResult,
  ErasureDecisionResult,
  ErasurePreviewRecord,
  ErasureRequestPage,
  ErasureRequestQuery,
  ErasureRequestRecord,
} from './types.ts';

export abstract class ErasureRequestRepository {
  /**
   * Records a request for a student the ability's `create` rules cover. A caller whose rules have
   * a condition asks for themself (PORTAL); staff record a written one and may name the guardian.
   */
  abstract create(
    access: InstituteReadAccess,
    data: CreateErasureRequestData,
  ): Promise<CreateErasureRequestResult>;
  /** Requests the ability's `read` rules cover, newest first. */
  abstract list(
    access: InstituteReadAccess,
    query: ErasureRequestQuery,
  ): Promise<ErasureRequestPage>;
  abstract findById(access: InstituteReadAccess, id: string): Promise<ErasureRequestRecord | null>;
  /** What is stored for the student, and what the institute's setup would erase now. */
  abstract preview(
    access: InstituteReadAccess,
    studentProfileId: string,
  ): Promise<ErasurePreviewRecord | null>;
  abstract withdraw(access: InstituteReadAccess, id: string): Promise<ErasureDecisionResult>;
  /**
   * Fixes what is erased from the setup and the student's status, with the decision, in one
   * transaction that holds both still. Refused to whoever asked or is a guardian of the student,
   * and when the setup or the status is not what the approver was shown.
   */
  abstract approve(
    access: InstituteReadAccess,
    id: string,
    expected: ErasureApprovalExpectation,
  ): Promise<ErasureApprovalResult>;
  abstract reject(
    access: InstituteReadAccess,
    id: string,
    reason: string,
  ): Promise<ErasureDecisionResult>;
}
