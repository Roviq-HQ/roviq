import type { MessagingSenderStatus } from '../enums/notification.ts';
import { defineStateMachine } from '../state-machine.ts';

export const MESSAGING_SENDER_STATE_MACHINE = defineStateMachine<MessagingSenderStatus>(
  'MessagingSender',
  {
    ACTIVE: ['PAUSED', 'BLOCKED'],
    PAUSED: ['ACTIVE', 'BLOCKED'],
    BLOCKED: ['ACTIVE'],
  },
);
