import type { LeaveStatus } from '../enums/leave.ts';
import { defineStateMachine } from '../state-machine.ts';

export const LEAVE_STATE_MACHINE = defineStateMachine<LeaveStatus>('Leave', {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
});
