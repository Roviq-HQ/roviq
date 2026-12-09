import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import { AttendanceMode, AttendanceStatus } from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { DateTimeScalar, I18nTextScalar } from '@roviq/nestjs-graphql';

registerEnumType(AttendanceStatus, {
  name: 'AttendanceStatus',
  description: 'Per-student attendance mark for a given session (PRESENT, ABSENT, LEAVE, LATE).',
});

registerEnumType(AttendanceMode, {
  name: 'AttendanceMode',
  description:
    'How an attendance entry was captured (MANUAL by teacher, APP check-in, BIOMETRIC device, IMPORT bulk).',
});

@ObjectType({
  description:
    'One attendance sitting for a section on a given date — whole-day when period is null, otherwise per lecture/period.',
})
export class AttendanceSessionModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sectionId!: string;

  @Field(() => ID)
  academicYearId!: string;

  @Field(() => String, { description: 'Date of attendance as ISO YYYY-MM-DD.' })
  date!: string;

  @Field(() => Int, {
    nullable: true,
    description: 'Period / lecture slot number. Null means whole-day (DAILY) attendance.',
  })
  period!: number | null;

  @Field(() => ID, {
    nullable: true,
    description: 'Subject / lecture being taught in this period (null for DAILY mode).',
  })
  subjectId!: string | null;

  @Field(() => ID, { description: 'Membership id of the staff who owns this session.' })
  lecturerId!: string;

  @Field(() => Boolean, {
    description: 'Flag set when another teacher requests override confirmation.',
  })
  overrideCheck!: boolean;

  @Field(() => DateTimeScalar)
  createdAt!: Date;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}

@ObjectType({ description: "A single student's attendance mark within a session." })
export class AttendanceEntryModel {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  sessionId!: string;

  @Field(() => ID, { description: 'Student membership id.' })
  studentId!: string;

  @Field(() => AttendanceStatus)
  status!: AttendanceStatus;

  @Field(() => AttendanceMode)
  mode!: AttendanceMode;

  @Field(() => String, { nullable: true })
  remarks!: string | null;

  @Field(() => DateTimeScalar, {
    description: 'Timestamp the mark was first set or last corrected.',
  })
  markedAt!: Date;

  @Field(() => DateTimeScalar)
  createdAt!: Date;

  @Field(() => DateTimeScalar)
  updatedAt!: Date;
}

@ObjectType({ description: 'Count of attendance entries bucketed by status.' })
export class AttendanceStatusCount {
  @Field(() => AttendanceStatus)
  status!: AttendanceStatus;

  @Field(() => Int)
  count!: number;
}

@ObjectType({
  description:
    "Attendance totals for one date within the caller's authorized sections, optionally narrowed to one section and academic year.",
})
export class AttendanceDateSummary {
  @Field(() => Int, { description: 'Attendance sessions (daily or per period) on the date.' })
  sessionCount!: number;

  @Field(() => Int, { description: 'Distinct students with at least one mark on the date.' })
  studentCount!: number;

  @Field(() => [AttendanceStatusCount], {
    description:
      'Marks per status. With several sessions a student is counted once per session, so these are mark totals, not student totals.',
  })
  counts!: AttendanceStatusCount[];
}

@ObjectType({
  description: 'A section the caller may read attendance for, with its standard for grouping.',
})
export class AttendanceSectionOption {
  @Field(() => ID)
  id!: string;

  @Field(() => I18nTextScalar)
  name!: I18nContent;

  @Field(() => String, { nullable: true })
  displayLabel!: string | null;

  @Field(() => ID)
  standardId!: string;

  @Field(() => I18nTextScalar)
  standardName!: I18nContent;

  @Field(() => ID, { nullable: true, description: 'Membership id of the class teacher.' })
  classTeacherId!: string | null;
}

@ObjectType({
  description: 'An attendance session plus its per-student entries and aggregate counts.',
})
export class AttendanceSessionWithEntriesModel {
  @Field(() => AttendanceSessionModel)
  session!: AttendanceSessionModel;

  @Field(() => [AttendanceEntryModel])
  entries!: AttendanceEntryModel[];

  @Field(() => [AttendanceStatusCount])
  counts!: AttendanceStatusCount[];
}

@ObjectType({
  description:
    "Per-student absentee report row — aggregates a student's attendance across all sessions in the requested date range.",
})
export class AbsenteeReportItem {
  @Field(() => ID, { description: 'Student membership id.' })
  studentId!: string;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description:
      "Student's first name (i18n) from the institute's profile copy; null when the student is no longer readable.",
  })
  studentFirstName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true, description: "Student's last name (i18n)." })
  studentLastName!: I18nContent | null;

  @Field(() => String, {
    nullable: true,
    description: "Student's admission number, to tell apart students with the same name.",
  })
  admissionNumber!: string | null;

  @Field(() => Int, {
    description:
      'Total number of attendance sessions this student had an entry in across the range.',
  })
  totalSessions!: number;

  @Field(() => Int, { description: 'Number of sessions marked PRESENT for this student.' })
  presentCount!: number;

  @Field(() => Int, { description: 'Number of sessions marked ABSENT for this student.' })
  absentCount!: number;

  @Field(() => Int, { description: 'Number of sessions marked LEAVE for this student.' })
  leaveCount!: number;

  @Field(() => Int, { description: 'Number of sessions marked LATE for this student.' })
  lateCount!: number;

  @Field(() => [String], {
    description:
      'Sorted, distinct list of ISO YYYY-MM-DD dates on which the student was marked ABSENT.',
  })
  absentDates!: string[];
}

@ObjectType({ description: 'A student marked ABSENT in a session, with the name to show.' })
export class AttendanceAbsentee {
  @Field(() => ID, { description: 'Student membership id.' })
  studentId!: string;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: 'First name (i18n); null when the student is no longer readable.',
  })
  firstName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true, description: 'Last name (i18n).' })
  lastName!: I18nContent | null;

  @Field(() => String, { nullable: true, description: 'Admission number.' })
  admissionNumber!: string | null;
}

@ObjectType({
  description:
    'One row per attendance session on the requested date — counts of marks plus the membership ids of absentees for the session.',
})
export class SectionDailyBreakdown {
  @Field(() => ID, { description: 'Section the session belongs to.' })
  sectionId!: string;

  @Field(() => I18nTextScalar, {
    description: 'Multi-language section name resolved server-side via a JOIN.',
  })
  sectionName!: I18nContent;

  @Field(() => Int, {
    nullable: true,
    description: 'Period / lecture slot number. Null for whole-day (DAILY) attendance.',
  })
  period!: number | null;

  @Field(() => ID, {
    nullable: true,
    description: 'Subject being taught in this session (null for DAILY mode).',
  })
  subjectId!: string | null;

  @Field(() => ID, { description: 'Membership id of the staff who owned this session.' })
  lecturerId!: string;

  @Field(() => I18nTextScalar, {
    nullable: true,
    description: "Lecturer's first name (i18n); null when the lecturer is no longer readable.",
  })
  lecturerFirstName!: I18nContent | null;

  @Field(() => I18nTextScalar, { nullable: true, description: "Lecturer's last name (i18n)." })
  lecturerLastName!: I18nContent | null;

  @Field(() => Int, { description: 'Number of PRESENT marks for this session.' })
  presentCount!: number;

  @Field(() => Int, { description: 'Number of ABSENT marks for this session.' })
  absentCount!: number;

  @Field(() => Int, { description: 'Number of LEAVE marks for this session.' })
  leaveCount!: number;

  @Field(() => Int, { description: 'Number of LATE marks for this session.' })
  lateCount!: number;

  @Field(() => [ID], {
    description: 'Membership ids of students marked ABSENT in this session.',
  })
  absenteeIds!: string[];

  @Field(() => [AttendanceAbsentee], {
    description:
      'Students marked ABSENT in this session, with their names; same order as absenteeIds.',
  })
  absentees!: AttendanceAbsentee[];
}

@ObjectType({
  description:
    'One row per attendance entry belonging to a single student across a date range — used for per-student attendance history.',
})
export class StudentHistoryItem {
  @Field(() => ID)
  sessionId!: string;

  @Field(() => ID)
  sectionId!: string;

  @Field(() => String, { description: 'ISO YYYY-MM-DD date of the session.' })
  date!: string;

  @Field(() => Int, { nullable: true })
  period!: number | null;

  @Field(() => ID, { nullable: true })
  subjectId!: string | null;

  @Field(() => AttendanceStatus)
  status!: AttendanceStatus;

  @Field(() => String, { nullable: true })
  remarks!: string | null;

  @Field(() => DateTimeScalar)
  markedAt!: Date;
}

@ObjectType({
  description:
    'A section the caller can take attendance in on a date, and whether its session is open and marked.',
})
export class AttendanceTask {
  @Field(() => ID)
  sectionId!: string;

  @Field(() => String, {
    nullable: true,
    description: "The section's display label; null when the section has none.",
  })
  sectionLabel!: string | null;

  @Field(() => I18nTextScalar, { description: "The section's name." })
  sectionName!: I18nContent;

  @Field(() => I18nTextScalar)
  standardName!: I18nContent;

  @Field(() => ID, { description: 'The academic year openAttendanceSession needs.' })
  academicYearId!: string;

  @Field(() => Int, { nullable: true, description: 'Null for the whole day.' })
  period!: number | null;

  @Field(() => String, { nullable: true, description: "The timetable period's label." })
  periodLabel!: string | null;

  @Field(() => String, { nullable: true, description: 'HH:mm, local time of the institute.' })
  startTime!: string | null;

  @Field(() => ID, { nullable: true })
  subjectId!: string | null;

  @Field(() => String, { nullable: true })
  subjectName!: string | null;

  @Field(() => ID, { nullable: true, description: 'Null when the session is not opened yet.' })
  sessionId!: string | null;

  @Field(() => Boolean, {
    description: 'True when the session exists and another lecturer opened it.',
  })
  takenByOther!: boolean;

  @Field(() => Int, { nullable: true, description: 'Null when no session exists.' })
  presentCount!: number | null;

  @Field(() => Int, { nullable: true, description: 'Null when no session exists.' })
  absentCount!: number | null;

  @Field(() => Int, { nullable: true, description: 'Null when no session exists.' })
  lateCount!: number | null;

  @Field(() => Int, { nullable: true, description: 'Null when no session exists.' })
  leaveCount!: number | null;

  @Field(() => Int, { description: 'Students enrolled in the section.' })
  totalCount!: number;
}

@ObjectType({ description: "One student's mark in one session of a section's register." })
export class AttendanceRegisterMark {
  @Field(() => ID, { description: "The student's membership id." })
  studentId!: string;

  @Field(() => String, { description: 'The session date, YYYY-MM-DD.' })
  date!: string;

  @Field(() => AttendanceStatus)
  status!: AttendanceStatus;
}
