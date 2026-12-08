import { ExamStatus, ExamType } from '@roviq/common-types';
import {
  academicYearsLive,
  attendanceEntriesLive,
  attendanceSessionsLive,
  type DrizzleDB,
  examMarksLive,
  examSchedulesLive,
  examsLive,
  gradeBandsLive,
  gradingSchemesLive,
  type I18nContent,
} from '@roviq/database';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type {
  ComponentMark,
  GradeBandInput,
} from '../../examination/examination-grading.service.ts';

/**
 * Examinations a certificate names. The form asks for the "School/Board annual examination last
 * taken": the year-end examination (final term where the institute runs terms) or a board one.
 */
const CERTIFICATE_EXAM_TYPES = [ExamType.FINAL_TERM, ExamType.ANNUAL, ExamType.BOARD];

export interface PublishedExam {
  name: I18nContent;
  yearLabel: string;
  /** The papers of the student's section, each with the student's mark; null when none. */
  papers: ReadonlyArray<{
    subjectId: string;
    maxMarks: number;
    mark: Omit<ComponentMark, 'maxMarks'> | null;
  }>;
  bands: readonly GradeBandInput[];
}

/**
 * The last year-end or board examination the student sat whose results are published, with every
 * paper of their section. Run inside `withTenant`. `membershipId` is the student's own membership.
 */
export async function lastPublishedExam(
  tx: DrizzleDB,
  membershipId: string,
): Promise<PublishedExam | null> {
  const [exam] = await tx
    .select({
      id: examsLive.id,
      name: examsLive.name,
      gradingSchemeId: examsLive.gradingSchemeId,
      yearLabel: academicYearsLive.label,
      sectionId: examSchedulesLive.sectionId,
    })
    .from(examMarksLive)
    .innerJoin(examSchedulesLive, eq(examSchedulesLive.id, examMarksLive.examScheduleId))
    .innerJoin(examsLive, eq(examsLive.id, examSchedulesLive.examId))
    .innerJoin(academicYearsLive, eq(academicYearsLive.id, examsLive.academicYearId))
    .where(
      and(
        eq(examMarksLive.studentId, membershipId),
        isNotNull(examMarksLive.obtainedMarks),
        eq(examMarksLive.isAbsent, false),
        eq(examMarksLive.isExempted, false),
        eq(examsLive.status, ExamStatus.RESULTS_PUBLISHED),
        inArray(examsLive.type, CERTIFICATE_EXAM_TYPES),
      ),
    )
    .orderBy(
      desc(academicYearsLive.startDate),
      sql`coalesce(${examsLive.endDate}, ${examsLive.startDate}) desc nulls last`,
      desc(examsLive.id),
    )
    .limit(1);
  if (!exam) return null;

  const papers = await tx
    .select({
      subjectId: examSchedulesLive.subjectId,
      maxMarks: examSchedulesLive.maxMarks,
      markId: examMarksLive.id,
      obtainedMarks: examMarksLive.obtainedMarks,
      isAbsent: examMarksLive.isAbsent,
      isExempted: examMarksLive.isExempted,
    })
    .from(examSchedulesLive)
    .leftJoin(
      examMarksLive,
      and(
        eq(examMarksLive.examScheduleId, examSchedulesLive.id),
        eq(examMarksLive.studentId, membershipId),
      ),
    )
    .where(
      and(eq(examSchedulesLive.examId, exam.id), eq(examSchedulesLive.sectionId, exam.sectionId)),
    );

  return {
    name: exam.name,
    yearLabel: exam.yearLabel,
    papers: papers.map((p) => ({
      subjectId: p.subjectId,
      maxMarks: Number(p.maxMarks),
      mark:
        p.markId === null
          ? null
          : {
              obtainedMarks: p.obtainedMarks,
              isAbsent: p.isAbsent ?? false,
              isExempted: p.isExempted ?? false,
            },
    })),
    bands: await gradeBandsOf(tx, exam.gradingSchemeId),
  };
}

/** The bands of the exam's scheme, or of the institute's default scholastic scheme. */
async function gradeBandsOf(tx: DrizzleDB, schemeId: string | null): Promise<GradeBandInput[]> {
  const scheme = schemeId
    ? eq(gradingSchemesLive.id, schemeId)
    : and(eq(gradingSchemesLive.kind, 'SCHOLASTIC'), eq(gradingSchemesLive.isDefault, true));
  return tx
    .select({
      grade: gradeBandsLive.grade,
      minPercent: gradeBandsLive.minPercent,
      maxPercent: gradeBandsLive.maxPercent,
      gradePoint: gradeBandsLive.gradePoint,
      isPassing: gradeBandsLive.isPassing,
      descriptor: gradeBandsLive.descriptor,
    })
    .from(gradeBandsLive)
    .innerJoin(gradingSchemesLive, eq(gradingSchemesLive.id, gradeBandsLive.gradingSchemeId))
    .where(scheme);
}

/**
 * Days of the year on which the student's attendance was taken, and those on which they were
 * present (on time or late). A whole-day session decides its day; otherwise one period does.
 * A day with no entry of the student is not counted. Run inside `withTenant`.
 */
export async function attendanceDays(
  tx: DrizzleDB,
  params: { membershipId: string; academicYearId: string },
): Promise<{ working: number; present: number }> {
  const isPresent = sql`${attendanceEntriesLive.status} in ('PRESENT', 'LATE')`;
  const days = await tx
    .select({
      date: attendanceSessionsLive.date,
      isPresent: sql<boolean>`coalesce(
        bool_or(${isPresent}) filter (where ${attendanceSessionsLive.period} is null),
        bool_or(${isPresent})
      )`,
    })
    .from(attendanceEntriesLive)
    .innerJoin(
      attendanceSessionsLive,
      eq(attendanceSessionsLive.id, attendanceEntriesLive.sessionId),
    )
    .where(
      and(
        eq(attendanceEntriesLive.studentId, params.membershipId),
        eq(attendanceSessionsLive.academicYearId, params.academicYearId),
      ),
    )
    .groupBy(attendanceSessionsLive.date);
  return { working: days.length, present: days.filter((d) => d.isPresent).length };
}
