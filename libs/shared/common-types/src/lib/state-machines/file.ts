import type { FileStatus } from '../enums/file.ts';
import { defineStateMachine } from '../state-machine.ts';

export const FILE_STATE_MACHINE = defineStateMachine<FileStatus>('File', {
  PENDING: ['READY', 'REJECTED', 'QUARANTINED'],
  READY: ['DELETED'],
  REJECTED: [],
  QUARANTINED: [],
  DELETED: [],
});
