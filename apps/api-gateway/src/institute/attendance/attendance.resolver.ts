import { UseGuards } from '@nestjs/common';
import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import {
  AbilityGuard,
  CheckAbility,
  CurrentReadAccess,
  type InstituteReadAccess,
} from '@roviq/casl';
import { Weekday } from '@roviq/common-types';
import { AttendanceService, REGISTER_MAX_DAYS } from './attendance.service.ts';
import { CreateAttendanceSessionInput } from './dto/create-attendance-session.input.ts';
import { BulkMarkAttendanceInput, MarkAttendanceInput } from './dto/mark-attendance.input.ts';
import {
  AbsenteeReportItem,
  AttendanceDateSummary,
  AttendanceEntryModel,
  AttendanceRegisterMark,
  AttendanceSectionOption,
  AttendanceSessionModel,
  AttendanceStatusCount,
  AttendanceTask,
  SectionDailyBreakdown,
  StudentHistoryItem,
} from './models/attendance.model.ts';
import type {
  AbsenteeReportRow,
  AttendanceEntryRecord,
  AttendanceSectionRow,
  AttendanceSessionRecord,
  AttendanceTaskRecord,
  RegisterMarkRow,
  SectionDailyBreakdownRow,
  StudentHistoryRow,
} from './repositories/types.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => AttendanceSessionModel)
export class AttendanceResolver {
  constructor(private readonly service: AttendanceService) {}

  @Query(() => AttendanceSessionModel)
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceSession(
    @Args('id', { type: () => ID }) id: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord> {
    return this.service.findSession(id, access);
  }

  @Query(() => [AttendanceSessionModel])
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceSessionsForSection(
    @Args('sectionId', { type: () => ID }) sectionId: string,
    @Args('startDate', { type: () => String }) startDate: string,
    @Args('endDate', { type: () => String }) endDate: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord[]> {
    return this.service.findSessionsForSection(sectionId, startDate, endDate, access);
  }

  @Query(() => [AttendanceSectionOption], {
    description:
      'Sections in the academic year whose attendance the caller may read, resolved from current server-side assignments.',
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceSections(
    @Args('academicYearId', { type: () => ID }) academicYearId: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceSectionRow[]> {
    return this.service.listSections(academicYearId, access);
  }

  @Query(() => [AttendanceEntryModel])
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceEntries(
    @Args('sessionId', { type: () => ID }) sessionId: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceEntryRecord[]> {
    return this.service.findEntries(sessionId, access);
  }

  @Query(() => [AttendanceStatusCount])
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceCounts(
    @Args('sessionId', { type: () => ID }) sessionId: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ) {
    return this.service.counts(sessionId, access);
  }

  @Query(() => AttendanceDateSummary, {
    description:
      "Attendance totals for a date across the caller's authorized sections. Pass sectionId/academicYearId to narrow; omitting them never widens beyond authorized sections.",
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceCountsForDate(
    @Args('date', { type: () => String }) date: string,
    @Args('sectionId', { type: () => ID, nullable: true }) sectionId: string | null,
    @Args('academicYearId', { type: () => ID, nullable: true }) academicYearId: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ) {
    return this.service.dateSummary({ date, sectionId, academicYearId }, access);
  }

  @Query(() => [AbsenteeReportItem], {
    description:
      "Per-student absentee report aggregated across sessions. Pass sectionId for one section, standardId for one standard, or neither for all of the caller's authorized sections.",
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceAbsenteesReport(
    @Args('sectionId', { type: () => ID, nullable: true }) sectionId: string | null,
    @Args('startDate', { type: () => String }) startDate: string,
    @Args('endDate', { type: () => String }) endDate: string,
    @Args('standardId', { type: () => ID, nullable: true }) standardId: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AbsenteeReportRow[]> {
    return this.service.absenteesReport({ sectionId, standardId, startDate, endDate }, access);
  }

  @Query(() => [SectionDailyBreakdown], {
    description:
      'One row per authorized attendance session on the given date — aggregate counts plus the list of ABSENT membership ids. Pass standardId to narrow to one standard.',
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceSectionDailyBreakdown(
    @Args('date', { type: () => String }) date: string,
    @Args('standardId', { type: () => ID, nullable: true }) standardId: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<SectionDailyBreakdownRow[]> {
    return this.service.sectionDailyBreakdown({ date, standardId }, access);
  }

  @Query(() => [StudentHistoryItem], {
    description:
      'Per-student attendance history — every mark for this student across the requested date range, newest first.',
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceStudentHistory(
    @Args('studentId', { type: () => ID }) studentId: string,
    @Args('startDate', { type: () => String }) startDate: string,
    @Args('endDate', { type: () => String }) endDate: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<StudentHistoryRow[]> {
    return this.service.studentHistory(studentId, startDate, endDate, access);
  }

  @Query(() => [AttendanceTask], {
    description:
      'What the caller can take attendance in on a date (YYYY-MM-DD): one task per section of the active academic year the caller may open attendance in, with its whole-day session and counts. Empty on a holiday and on a weekday the institute does not work. An institute that takes attendance per lecture is refused with UNPROCESSABLE_ENTITY.',
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async myAttendanceTasks(
    @Args('date', { type: () => String }) date: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceTaskRecord[]> {
    return this.service.myTasks(date, access);
  }

  @Query(() => [Weekday], {
    description:
      "Weekdays attendance can be opened on: the working days of the active academic year's ACTIVE timetable, or Monday to Saturday when it has none. Opening a session on another weekday answers ATTENDANCE_NOT_WORKING_DAY.",
  })
  // The days are the timetable's, not rows of attendance: whoever reads the timetable reads them.
  @CheckAbility({ action: 'read', subject: 'Timetable' })
  async attendanceWorkingDays(): Promise<readonly Weekday[]> {
    return this.service.workingDays();
  }

  @Query(() => [AttendanceRegisterMark], {
    description: `Every mark of a section's sessions from startDate to endDate (YYYY-MM-DD, at most ${REGISTER_MAX_DAYS} days, VALIDATION_FAILED otherwise), ordered by date: the sessions of one period, or the whole-day sessions when period is omitted. A section the caller may not read is SECTION_NOT_FOUND.`,
  })
  @CheckAbility({ action: 'read', subject: 'Attendance', rows: 'scoped' })
  async attendanceRegister(
    @Args('sectionId', { type: () => ID }) sectionId: string,
    @Args('startDate', { type: () => String }) startDate: string,
    @Args('endDate', { type: () => String }) endDate: string,
    @Args('period', { type: () => Int, nullable: true }) period: number | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<RegisterMarkRow[]> {
    return this.service.register({ sectionId, startDate, endDate, period: period ?? null }, access);
  }

  @Query(() => [ID], {
    description:
      "Membership ids of the section's students with an approved leave covering date (YYYY-MM-DD): the students a new session of that day starts as LEAVE. Only for a caller who may open attendance in the section; any other section is SECTION_NOT_FOUND.",
  })
  @CheckAbility({ action: 'create', subject: 'Attendance', rows: 'scoped' })
  async attendanceStudentsOnLeave(
    @Args('sectionId', { type: () => ID }) sectionId: string,
    @Args('date', { type: () => String }) date: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<string[]> {
    return this.service.studentsOnLeave(sectionId, date, access);
  }

  @Mutation(() => AttendanceSessionModel, {
    description:
      'Open a session and seed its roster. A date before today also needs `create` on AttendanceOverride for the section (ATTENDANCE_OVERRIDE_FORBIDDEN otherwise): a class teacher has it for their own sections. A holiday answers ATTENDANCE_ON_HOLIDAY and a weekday the institute does not work ATTENDANCE_NOT_WORKING_DAY.',
  })
  @CheckAbility({ action: 'create', subject: 'Attendance', rows: 'scoped' })
  async openAttendanceSession(
    @Args('input') input: CreateAttendanceSessionInput,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord> {
    return this.service.openSession(input, access);
  }

  @Mutation(() => AttendanceSessionModel, {
    description:
      'Override an existing attendance session — replaces lecturer and/or subject. A past-dated session needs `manage` on AttendanceOverride, which a class teacher does not have.',
  })
  @CheckAbility({ action: 'update', subject: 'Attendance', rows: 'scoped' })
  async overrideAttendanceSession(
    @Args('sessionId', { type: () => ID }) sessionId: string,
    @Args('lecturerId', { type: () => ID }) lecturerId: string,
    @Args('subjectId', { type: () => ID, nullable: true }) subjectId: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceSessionRecord> {
    return this.service.overrideSession(sessionId, lecturerId, subjectId, access);
  }

  @Mutation(() => AttendanceEntryModel, {
    description:
      'Mark a single student. For sessions older than today this throws ATTENDANCE_EDIT_WINDOW_CLOSED unless the caller supplies `overridePastDay: true`, and ATTENDANCE_OVERRIDE_FORBIDDEN unless the caller may `update` AttendanceOverride for the section. Overrides are audited.',
  })
  @CheckAbility({ action: 'update', subject: 'Attendance', rows: 'scoped' })
  async markAttendance(
    @Args('input') input: MarkAttendanceInput,
    @Args('overridePastDay', { type: () => Boolean, nullable: true })
    overridePastDay: boolean | null,
    @Args('overrideReason', { type: () => String, nullable: true })
    overrideReason: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceEntryRecord> {
    return this.service.markAttendance(
      input,
      { overridePastDay: overridePastDay ?? false, overrideReason },
      access,
    );
  }

  @Mutation(() => [AttendanceEntryModel], {
    description:
      'Bulk-mark a roster. Same past-day guard as markAttendance: `overridePastDay: true` plus the AttendanceOverride permission.',
  })
  @CheckAbility({ action: 'update', subject: 'Attendance', rows: 'scoped' })
  async bulkMarkAttendance(
    @Args('input') input: BulkMarkAttendanceInput,
    @Args('overridePastDay', { type: () => Boolean, nullable: true })
    overridePastDay: boolean | null,
    @Args('overrideReason', { type: () => String, nullable: true })
    overrideReason: string | null,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<AttendanceEntryRecord[]> {
    return this.service.bulkMark(
      input,
      { overridePastDay: overridePastDay ?? false, overrideReason },
      access,
    );
  }

  @Mutation(() => Boolean, {
    description:
      'Soft-delete a session. A past-dated session needs `manage` on AttendanceOverride, which a class teacher does not have, so a past register cannot be deleted and re-seeded.',
  })
  @CheckAbility({ action: 'delete', subject: 'Attendance', rows: 'scoped' })
  async deleteAttendanceSession(
    @Args('id', { type: () => ID }) id: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<boolean> {
    return this.service.deleteSession(id, access);
  }
}
