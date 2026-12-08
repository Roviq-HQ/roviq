import type { AcademicYearStatus } from '../enums/institute.ts';
import { defineStateMachine } from '../state-machine.ts';

export const ACADEMIC_YEAR_STATE_MACHINE = defineStateMachine<AcademicYearStatus>('AcademicYear', {
  PLANNING: ['ACTIVE'],
  ACTIVE: ['COMPLETING'],
  COMPLETING: ['ARCHIVED'],
  ARCHIVED: [],
});
