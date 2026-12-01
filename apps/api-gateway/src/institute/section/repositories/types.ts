import type { GenderRestriction, I18nContent } from '@roviq/database';

export interface SectionRecord {
  id: string;
  tenantId: string;
  standardId: string;
  academicYearId: string;
  name: I18nContent;
  displayLabel: string | null;
  stream: { name: string; code: string } | null;
  mediumOfInstruction: string | null;
  shift: string | null;
  classTeacherId: string | null;
  room: string | null;
  capacity: number | null;
  currentStrength: number;
  genderRestriction: GenderRestriction;
  displayOrder: number;
  startTime: string | null;
  endTime: string | null;
  batchStatus: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A staff member who may be a class teacher. */
export interface ClassTeacherOption {
  membershipId: string;
  firstName: I18nContent;
  lastName: I18nContent | null;
}

export interface CreateSectionData {
  standardId: string;
  academicYearId: string;
  name: I18nContent;
  displayLabel?: string;
  stream?: { name: string; code: string };
  mediumOfInstruction?: string;
  shift?: string;
  classTeacherId?: string;
  room?: string;
  capacity?: number;
  genderRestriction?: string;
  displayOrder?: number;
  startTime?: string;
  endTime?: string;
  batchStatus?: string;
}

export interface UpdateSectionData {
  name?: I18nContent;
  displayLabel?: string;
  stream?: { name: string; code: string };
  mediumOfInstruction?: string;
  shift?: string;
  classTeacherId?: string | null;
  room?: string;
  capacity?: number;
  genderRestriction?: string;
  displayOrder?: number;
  startTime?: string;
  endTime?: string;
  batchStatus?: string;
}

export type SectionWriteFailure =
  | { kind: 'year_not_found' }
  | { kind: 'standard_not_found' }
  | { kind: 'section_not_found' }
  | { kind: 'class_teacher_not_found' };

export type SectionWriteResult = SectionWriteFailure | { kind: 'ok'; record: SectionRecord };
