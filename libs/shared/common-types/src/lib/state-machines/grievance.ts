import type { GrievanceStatus } from '../enums/grievance';
import { defineStateMachine } from '../state-machine';

/** The database holds the same rule (trigger `grievances_guard`): a grievance never moves back. */
export const GRIEVANCE_STATE_MACHINE = defineStateMachine<GrievanceStatus>('Grievance', {
  OPEN: ['IN_PROGRESS', 'RESOLVED'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: [],
});
