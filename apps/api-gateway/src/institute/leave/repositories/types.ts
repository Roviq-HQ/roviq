import type { LeaveStatus, LeaveType } from '@roviq/common-types';
import type { FileRecord } from '../../../files/repositories/types.ts';

/** Who the leave is for, as shown next to it. */
export interface LeaveApplicantRecord {
  firstName: Record<string, string>;
  lastName: Record<string, string> | null;
  /** Set when the applicant is a student. */
  admissionNumber: string | null;
}

/** What the caller may do with the leave in its present status. */
export interface LeaveViewerActions {
  approve: boolean;
  reject: boolean;
  cancel: boolean;
  withdraw: boolean;
}

export interface LeaveRecord {
  id: string;
  tenantId: string;
  userId: string;
  startDate: string;
  endDate: string;
  type: LeaveType;
  reason: string;
  status: LeaveStatus;
  /** Null when the membership has no profile row. */
  applicant: LeaveApplicantRecord | null;
  /** Supporting documents, oldest first. */
  files: FileRecord[];
  decidedBy: string | null;
  /** Null before a decision, or when the deciding membership has no profile row. */
  decider: LeaveApplicantRecord | null;
  viewerCan: LeaveViewerActions;
  createdAt: Date;
  updatedAt: Date;
}

/** `overlap`: the person already has a pending or approved leave on some of these dates. */
export type LeaveWriteResult = { kind: 'ok'; record: LeaveRecord } | { kind: 'overlap' };

export interface CreateLeaveData {
  userId: string;
  startDate: string;
  endDate: string;
  type: LeaveType;
  reason: string;
  /** Verified uploads to attach (see FileService.verifyUploads). */
  fileIds: string[];
}

export interface UpdateLeaveData {
  startDate?: string;
  endDate?: string;
  type?: LeaveType;
  reason?: string;
  /** Full new set of attachments. Omitted: attachments stay as they are. */
  fileIds?: string[];
}

export interface LeaveListQuery {
  userId?: string;
  status?: LeaveStatus;
  type?: LeaveType;
  startDate?: string;
  endDate?: string;
}

export interface LeaveOnDateQuery {
  date: string;
  userIds: string[];
}
