import type { DataRetention, GrievanceCategory, GrievanceStatus } from '@roviq/common-types';

export interface GrievancePersonRecord {
  firstName: Record<string, string>;
  lastName: Record<string, string> | null;
  admissionNumber: string | null;
}

export interface GrievanceRecord {
  id: string;
  grievanceNumber: string;
  category: GrievanceCategory;
  description: string;
  status: GrievanceStatus;
  raisedAt: Date;
  dueAt: Date;
  overdue: boolean;
  response: string | null;
  resolvedAt: Date | null;
  student: GrievancePersonRecord | null;
  raisedBy: GrievancePersonRecord | null;
  resolvedBy: GrievancePersonRecord | null;
}

/** As the member who raised it sees it. */
export interface OwnGrievanceRecord extends GrievanceRecord {
  /** It concerns a child the member is no longer linked to; `student` is null then. */
  studentNoLongerLinked: boolean;
}

export interface RaiseGrievanceData {
  category: GrievanceCategory;
  description: string;
  studentProfileId: string | null;
}

export type RaiseGrievanceResult =
  | { kind: 'ok'; record: OwnGrievanceRecord }
  | { kind: 'student_not_found' }
  | { kind: 'limit_reached' };

/** `lost`: another answer or start came first, or the grievance is gone. */
export type GrievanceTransitionResult = { kind: 'ok'; record: GrievanceRecord } | { kind: 'lost' };

export interface GrievanceQuery {
  status: GrievanceStatus | null;
  overdue: boolean;
  first: number;
  afterId: string | null;
}

export interface GrievancePage {
  records: GrievanceRecord[];
  hasNextPage: boolean;
  totalCount: number;
}

/** The setting (an institute that never set it: both periods null) and what was erased so far. */
export interface DataRetentionRecord extends DataRetention {
  erasedEnquiries: number;
  erasedApplications: number;
}

export type DataRetentionSaveResult =
  | { kind: 'changed' }
  | { kind: 'saved'; row: DataRetentionRecord };

export interface DataRetentionPreviewRecord {
  enquiries: number;
  applications: number;
}
