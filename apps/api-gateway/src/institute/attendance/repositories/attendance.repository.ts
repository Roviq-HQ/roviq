import type { InstituteReadAccess } from '@roviq/casl';
import type { Weekday } from '@roviq/common-types';
import type {
  AbsenteeReportRow,
  AbsenteesReportQuery,
  AttendanceEntryRecord,
  AttendanceSectionRow,
  AttendanceSectionScope,
  AttendanceSessionRecord,
  CreateSessionData,
  DailyTaskRow,
  DateSummaryQuery,
  DateSummaryRow,
  InstituteDaySettings,
  RegisterQuery,
  RegisterResult,
  SectionDailyBreakdownQuery,
  SectionDailyBreakdownRow,
  SessionDateRangeQuery,
  SessionQuery,
  StudentHistoryQuery,
  StudentHistoryRow,
  StudentsOnLeaveQuery,
  StudentsOnLeaveResult,
  UpsertEntryData,
} from './types.ts';

export abstract class AttendanceRepository {
  abstract findSessionById(
    id: string,
    access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord | null>;
  abstract findSession(query: SessionQuery): Promise<AttendanceSessionRecord | null>;
  abstract findSessionsInRange(
    query: SessionDateRangeQuery,
    access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord[]>;
  abstract findSectionScope(sectionId: string): Promise<AttendanceSectionScope | null>;
  abstract listSections(
    academicYearId: string,
    access: InstituteReadAccess,
  ): Promise<AttendanceSectionRow[]>;
  abstract isStudentInSession(
    session: AttendanceSessionRecord,
    studentId: string,
  ): Promise<boolean>;
  /**
   * Reads the lecturer's membership and the subject under the caller's institute. The foreign
   * keys of a session accept any institute's row.
   */
  abstract findMissingSessionRef(refs: {
    lecturerId?: string;
    subjectId?: string | null;
  }): Promise<'lecturer' | 'subject' | null>;
  abstract createSession(data: CreateSessionData): Promise<AttendanceSessionRecord>;
  abstract assignLecturer(sessionId: string, lecturerId: string): Promise<AttendanceSessionRecord>;
  abstract setSubject(
    sessionId: string,
    subjectId: string | null,
  ): Promise<AttendanceSessionRecord>;

  abstract findEntriesBySession(
    sessionId: string,
    access: InstituteReadAccess,
  ): Promise<AttendanceEntryRecord[]>;
  abstract findEntry(sessionId: string, studentId: string): Promise<AttendanceEntryRecord | null>;
  abstract bulkInsertEntries(
    entries: Array<Omit<UpsertEntryData, 'sessionId'> & { sessionId: string }>,
  ): Promise<AttendanceEntryRecord[]>;
  abstract upsertEntry(data: UpsertEntryData): Promise<AttendanceEntryRecord>;

  abstract countByStatus(
    sessionId: string,
    access: InstituteReadAccess,
  ): Promise<Record<string, number>>;
  abstract dateSummary(
    query: DateSummaryQuery,
    access: InstituteReadAccess,
  ): Promise<DateSummaryRow>;

  abstract absenteesReport(
    query: AbsenteesReportQuery,
    access: InstituteReadAccess,
  ): Promise<AbsenteeReportRow[]>;
  abstract sectionDailyBreakdown(
    query: SectionDailyBreakdownQuery,
    access: InstituteReadAccess,
  ): Promise<SectionDailyBreakdownRow[]>;
  abstract studentHistory(
    query: StudentHistoryQuery,
    access: InstituteReadAccess,
  ): Promise<StudentHistoryRow[]>;

  abstract softDeleteSession(id: string): Promise<void>;

  abstract findDaySettings(access: InstituteReadAccess): Promise<InstituteDaySettings>;
  /**
   * Weekdays the ACTIVE timetable of an academic year runs: of the given year, or of the active
   * year when none is given. `null` when that year has no ACTIVE timetable.
   */
  abstract findWorkingDays(academicYearId: string | null): Promise<Weekday[] | null>;
  /**
   * Sections of the active academic year the caller may open attendance in, each with its
   * whole-day session on the date and that session's counts, in one statement.
   */
  abstract listDailyTasks(date: string, access: InstituteReadAccess): Promise<DailyTaskRow[]>;
  /**
   * Marks of a section's sessions in a date range. A section the caller may not read is
   * `section_not_found`, like a section of no row.
   */
  abstract findRegister(query: RegisterQuery, access: InstituteReadAccess): Promise<RegisterResult>;
  /**
   * Membership ids of a section's students with an approved leave covering the date. A section
   * the caller may not open attendance in is `section_not_found`, like a section of no row.
   */
  abstract findStudentsOnLeave(
    query: StudentsOnLeaveQuery,
    access: InstituteReadAccess,
  ): Promise<StudentsOnLeaveResult>;
}
