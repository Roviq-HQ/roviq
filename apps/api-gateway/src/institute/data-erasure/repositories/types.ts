import type {
  DataErasureChannel,
  DataErasureStatus,
  ErasureKeepReason,
  ErasurePolicy,
  ErasureRowKey,
  ErasureStudentState,
} from '@roviq/common-types';
import type { PersonRecord } from '../../privacy/repositories/person-names';
import type { ErasureReportView } from '../erasure-report';

export interface ErasureRequestRecord {
  id: string;
  studentProfileId: string;
  student: PersonRecord | null;
  channel: DataErasureChannel;
  status: DataErasureStatus;
  /** Only for staff and for whoever wrote it. */
  note: string | null;
  requestedAt: Date;
  dueAt: Date;
  overdue: boolean;
  requestedByCaller: boolean;
  /** Staff only. */
  requestedBy: PersonRecord | null;
  /** Staff only: the guardian a written request came from. */
  guardian: PersonRecord | null;
  decidedBy: PersonRecord | null;
  decidedAt: Date | null;
  rejectionReason: string | null;
  studentState: ErasureStudentState | null;
  policyVersion: number | null;
  eraseItems: ErasureRowKey[] | null;
  startedAt: Date | null;
  completedAt: Date | null;
  /** What it says of the person's other records is for who may approve. */
  report: ErasureReportView | null;
  /** Staff only. */
  failureCode: string | null;
  /** The caller may take it back now. */
  canWithdraw: boolean;
  /** The caller asked, was named, or is a guardian of the student: somebody else approves. */
  isOwnRequest: boolean;
  /**
   * Staff only, for a guardian's own request: whether they still have access to the student.
   * Null for a written request.
   */
  requesterStillLinked: boolean | null;
}

export interface CreateErasureRequestData {
  studentProfileId: string;
  note: string | null;
  guardianProfileId: string | null;
}

export type CreateErasureRequestResult =
  | { kind: 'ok'; record: ErasureRequestRecord }
  | { kind: 'student_not_found' }
  | { kind: 'guardian_not_found' }
  | { kind: 'guardian_not_allowed' }
  | { kind: 'already_open' };

export type ErasureDecisionResult =
  | { kind: 'ok'; record: ErasureRequestRecord }
  | { kind: 'not_found' }
  /** Somebody else's request, taken back by a member of the staff. */
  | { kind: 'not_requester' }
  | { kind: 'wrong_status'; status: DataErasureStatus };

export type ErasureApprovalResult =
  | ErasureDecisionResult
  | { kind: 'own_request' }
  | { kind: 'policy_not_set' }
  | { kind: 'changed' }
  | { kind: 'nothing_to_erase' };

/** What the approver was shown. */
export interface ErasureApprovalExpectation {
  policyVersion: number;
  studentState: ErasureStudentState;
}

export interface ErasureRequestQuery {
  status: DataErasureStatus | null;
  overdue: boolean;
  studentProfileId: string | null;
  first: number;
  afterId: string | null;
}

export interface ErasureRequestPage {
  records: ErasureRequestRecord[];
  hasNextPage: boolean;
  totalCount: number;
}

/** A row as an erasure would leave it now; without numbers where they are not given to the caller. */
export interface ErasurePreviewItemRecord {
  key: ErasureRowKey;
  /** The setup erases it for a student in this state. */
  ticked: boolean;
  erased: number | null;
  kept: number | null;
  reason: ErasureKeepReason | null;
}

export interface ErasurePreviewRecord {
  studentState: ErasureStudentState;
  policySet: boolean;
  policyVersion: number | null;
  /** The counts are those the report would give. */
  exact: boolean;
  items: ErasurePreviewItemRecord[];
}

export interface ErasurePolicyRecord {
  policy: ErasurePolicy;
  /** Staff only. */
  savedBy: PersonRecord | null;
}

export type ErasurePolicySaveResult =
  | { kind: 'changed' }
  | { kind: 'saved'; record: ErasurePolicyRecord };
