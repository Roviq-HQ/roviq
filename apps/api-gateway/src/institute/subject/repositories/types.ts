import type { SubjectType } from '@roviq/database';

/** A subject linked to a standard, reduced to label/dropdown identity. */
export interface SubjectNameOption {
  id: string;
  name: string;
  standardId: string;
}

export interface SubjectRecord {
  id: string;
  tenantId: string;
  name: string;
  shortName: string | null;
  boardCode: string | null;
  type: SubjectType;
  isMandatory: boolean;
  hasPractical: boolean;
  theoryMarks: number | null;
  practicalMarks: number | null;
  internalMarks: number | null;
  isElective: boolean;
  electiveGroup: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A subject taught in a section. */
export interface SectionSubjectLink {
  subjectId: string;
  sectionId: string;
}

export interface CreateSubjectData {
  name: string;
  shortName?: string;
  boardCode?: string;
  type?: string;
  isMandatory?: boolean;
  hasPractical?: boolean;
  theoryMarks?: number;
  practicalMarks?: number;
  internalMarks?: number;
  isElective?: boolean;
  electiveGroup?: string;
  standardIds?: string[];
  sectionIds?: string[];
}

export interface UpdateSubjectData {
  name?: string;
  shortName?: string;
  boardCode?: string;
  type?: string;
  isMandatory?: boolean;
  hasPractical?: boolean;
  theoryMarks?: number;
  practicalMarks?: number;
  internalMarks?: number;
  isElective?: boolean;
  electiveGroup?: string;
}

export type SubjectLinkFailure =
  | { kind: 'subject_not_found' }
  | { kind: 'standard_not_found' }
  | { kind: 'section_not_found' };

export type SubjectLinkResult = SubjectLinkFailure | { kind: 'ok' };

export type CreateSubjectResult =
  | { kind: 'standard_not_found' }
  | { kind: 'section_not_found' }
  | { kind: 'ok'; record: SubjectRecord };
