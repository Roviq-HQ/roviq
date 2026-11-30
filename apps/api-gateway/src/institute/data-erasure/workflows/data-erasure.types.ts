export const DATA_ERASURE_TASK_QUEUE = 'data-erasure';
/** The kind in the workflow id; the id carries the institute and the request. */
export const DATA_ERASURE_WORKFLOW_KIND = 'data-erasure';

export interface DataErasureInput {
  tenantId: string;
  requestId: string;
}

/** Why a run stopped; stored on the request. */
export const ERASURE_FAILURE = {
  /** At least one row could not be erased. */
  ERASE_FAILED: 'ERASE_FAILED',
  /** Execution was switched off on the server while the run was going. */
  EXECUTION_OFF: 'EXECUTION_OFF',
  /** A file could not be removed from storage. */
  FILE_NOT_REMOVED: 'FILE_NOT_REMOVED',
  /** The result could not be stored. */
  NOT_COMPLETED: 'NOT_COMPLETED',
} as const;

export type ErasureFailure = keyof typeof ERASURE_FAILURE;
