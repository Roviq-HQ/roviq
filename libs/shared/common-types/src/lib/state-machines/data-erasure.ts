import type { DataErasureStatus } from '../enums/data-erasure.ts';
import { defineStateMachine } from '../state-machine.ts';

/** The database holds the same rule (trigger `data_erasure_requests_guard`). */
export const DATA_ERASURE_STATE_MACHINE = defineStateMachine<DataErasureStatus>('DataErasure', {
  PENDING: ['APPROVED', 'REJECTED', 'WITHDRAWN'],
  APPROVED: ['IN_PROGRESS'],
  IN_PROGRESS: ['COMPLETED', 'FAILED'],
  FAILED: ['IN_PROGRESS'],
  COMPLETED: [],
  REJECTED: [],
  WITHDRAWN: [],
});
