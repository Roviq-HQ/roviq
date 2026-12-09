import type { AttendanceType } from '@roviq/common-types';
import type { AttendanceMode, AttendanceStatus, I18nContent } from '@roviq/database';

export interface AttendanceSessionRecord {
  id: string;
  tenantId: string;
  sectionId: string;
  academicYearId: string;
  date: string;
  period: number | null;
  subjectId: string | null;
  lecturerId: string;
  overrideCheck: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AttendanceEntryRecord {
  id: string;
  tenantId: string;
  sessionId: string;
  studentId: string;
  status: AttendanceStatus;
  mode: AttendanceMode;
  remarks: string | null;
  markedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateSessionData {
  sectionId: string;
  academicYearId: string;
  date: string;
  period?: number | null;
  subjectId?: string | null;
  lecturerId: string;
}

export interface UpsertEntryData {
  sessionId: string;
  studentId: string;
  status: AttendanceStatus;
  mode?: AttendanceMode;
  remarks?: string | null;
}

export interface SessionQuery {
  sectionId: string;
  date: string;
  period?: number | null;
}

export interface SessionDateRangeQuery {
  sectionId?: string;
  startDate: string;
  endDate: string;
}

export interface AbsenteesReportQuery {
  sectionId: string | null;
  standardId: string | null;
  startDate: string;
  endDate: string;
}

/** A person named by membership id; the fields are null when the institute has no readable profile. */
export interface MembershipNameRow {
  firstName: I18nContent | null;
  lastName: I18nContent | null;
  /** Null for staff. */
  admissionNumber: string | null;
}

export interface AbsenteeReportRow {
  studentId: string;
  studentFirstName: I18nContent | null;
  studentLastName: I18nContent | null;
  admissionNumber: string | null;
  totalSessions: number;
  presentCount: number;
  absentCount: number;
  leaveCount: number;
  lateCount: number;
  absentDates: string[];
}

export interface SectionDailyBreakdownRow {
  sessionId: string;
  sectionId: string;
  /** Multi-language section name resolved from a JOIN — empty object when missing. */
  sectionName: Record<string, string>;
  period: number | null;
  subjectId: string | null;
  lecturerId: string;
  lecturerFirstName: I18nContent | null;
  lecturerLastName: I18nContent | null;
  presentCount: number;
  absentCount: number;
  leaveCount: number;
  lateCount: number;
  absenteeIds: string[];
  absentees: Array<MembershipNameRow & { studentId: string }>;
}

export interface StudentHistoryQuery {
  studentId: string;
  startDate: string;
  endDate: string;
}

export interface StudentHistoryRow {
  sessionId: string;
  sectionId: string;
  date: string;
  period: number | null;
  subjectId: string | null;
  status: string;
  remarks: string | null;
  markedAt: Date;
}

export interface DateSummaryQuery {
  date: string;
  sectionId: string | null;
  academicYearId: string | null;
}

export interface DateSummaryRow {
  sessionCount: number;
  studentCount: number;
  counts: Record<string, number>;
}

export interface SectionDailyBreakdownQuery {
  date: string;
  standardId: string | null;
}

export interface AttendanceSectionRow {
  id: string;
  name: Record<string, string>;
  displayLabel: string | null;
  standardId: string;
  standardName: Record<string, string>;
  classTeacherId: string | null;
}

/** Persisted fields CASL conditions may reference when authorizing a write. */
export interface AttendanceSectionScope {
  sectionId: string;
  standardId: string;
  academicYearId: string;
}

/** The institute settings that decide what an attendance day is. */
export interface InstituteDaySettings {
  /** IANA zone of the institute: "today" is this zone's calendar day. */
  timezone: string;
  attendanceType: AttendanceType;
}

/** A section the caller may open attendance in, with its whole-day session on one date. */
export interface DailyTaskRow {
  sectionId: string;
  sectionLabel: string | null;
  sectionName: I18nContent;
  standardName: I18nContent;
  academicYearId: string;
  /** Enrolled students of the section. */
  totalCount: number;
  /** Null when no whole-day session exists on the date. */
  sessionId: string | null;
  lecturerId: string | null;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  leaveCount: number;
}

export interface RegisterQuery {
  sectionId: string;
  startDate: string;
  endDate: string;
  /** Null: the whole-day sessions. */
  period: number | null;
}

export interface RegisterMarkRow {
  studentId: string;
  date: string;
  status: AttendanceStatus;
}

export interface StudentsOnLeaveQuery {
  sectionId: string;
  date: string;
}

export type StudentsOnLeaveResult =
  | { kind: 'section_not_found' }
  | { kind: 'ok'; studentIds: string[] };

export type RegisterResult =
  | { kind: 'section_not_found' }
  | { kind: 'ok'; marks: RegisterMarkRow[] };

/** What `myAttendanceTasks` returns for one section (and, lecture-wise, one period). */
export interface AttendanceTaskRecord {
  sectionId: string;
  sectionLabel: string | null;
  sectionName: I18nContent;
  standardName: I18nContent;
  academicYearId: string;
  period: number | null;
  periodLabel: string | null;
  startTime: string | null;
  subjectId: string | null;
  subjectName: string | null;
  sessionId: string | null;
  takenByOther: boolean;
  presentCount: number | null;
  absentCount: number | null;
  lateCount: number | null;
  leaveCount: number | null;
  totalCount: number;
}
