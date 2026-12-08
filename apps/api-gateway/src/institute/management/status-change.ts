import {
  BusinessException,
  ErrorCode,
  INSTITUTE_STATE_MACHINE,
  type InstituteStatus,
} from '@roviq/common-types';
import type { InstituteRecord } from './repositories/types.ts';

/** The row a status change wrote; null means the status was no longer the one that was read. */
export function assertStatusChanged(record: InstituteRecord | null): InstituteRecord {
  if (!record) {
    throw new BusinessException(
      ErrorCode.CONCURRENT_MODIFICATION,
      'The institute was changed meanwhile',
    );
  }
  return record;
}

/** For an operation that starts from fewer statuses than the state machine allows. */
export function assertStatusIs(current: InstituteStatus, expected: InstituteStatus): void {
  if (current === expected) return;
  throw new BusinessException(
    ErrorCode.INVALID_STATE_TRANSITION,
    `${INSTITUTE_STATE_MACHINE.name}: status is ${current}, must be ${expected}`,
  );
}
