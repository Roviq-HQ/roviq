import { subject } from '@casl/ability';
import { Injectable } from '@nestjs/common';
import {
  type AppAbility,
  type AssessmentComponent,
  BusinessException,
  ErrorCode,
  type ExamType,
  type ResultStatus,
  sectionSubjectKey,
} from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { ExaminationGradingService, type GradeBandInput } from './examination-grading.service.ts';
import { assertExamRefs } from './examination-refs.ts';
import { ExaminationRepository } from './repositories/examination.repository.ts';
import type {
  CoScholasticAssessmentRecord,
  ExamMarkRecord,
  ExamRecord,
  ExamScheduleRecord,
  ExamTopicAssessmentRecord,
  GradeBandRecord,
  UpsertCoScholasticAssessmentData,
  UpsertExamMarkData,
  UpsertTopicAssessmentData,
  YearSectionRow,
} from './repositories/types.ts';

/** One student's row in a marks sheet (existing mark merged onto the roster). */
export interface MarksSheetRow {
  studentId: string;
  studentProfileId: string;
  rollNumber: string | null;
  name: string;
  obtainedMarks: number | null;
  isAbsent: boolean;
  isExempted: boolean;
  remarks: string | null;
}

export interface MarksSheet {
  schedule: ExamScheduleRecord;
  rows: MarksSheetRow[];
}

/** One part of a subject in an exam (theory, practical, internal…) for one student. */
export interface ComponentResultRow {
  component: AssessmentComponent;
  maxMarks: number;
  passMarks: number | null;
  obtainedMarks: number | null;
  isAbsent: boolean;
  isExempted: boolean;
}

/** A paper the caller may enter marks for now, with how far its entry is. */
export interface MarksEntryTask {
  examScheduleId: string;
  examId: string;
  examName: I18nContent;
  examType: ExamType;
  sectionId: string;
  sectionLabel: string | null;
  sectionName: I18nContent;
  standardName: I18nContent;
  subjectId: string;
  subjectName: string;
  component: AssessmentComponent;
  maxMarks: number;
  passMarks: number | null;
  studentCount: number;
  enteredCount: number;
}

export interface SubjectResultRow {
  components: ComponentResultRow[];
  subjectId: string;
  subjectName: string;
  maxMarks: number;
  obtainedMarks: number;
  percentage: number;
  grade: string | null;
  gradePoint: number | null;
  isAbsent: boolean;
  isExempted: boolean;
  isPassing: boolean;
}

export interface StudentExamResult {
  studentId: string;
  studentProfileId: string;
  rollNumber: string | null;
  name: string;
  subjects: SubjectResultRow[];
  maxMarks: number;
  obtainedMarks: number;
  percentage: number;
  gpa: number | null;
  resultStatus: ResultStatus;
  rank: number | null;
}

@Injectable()
export class ExaminationMarksService {
  constructor(
    private readonly repo: ExaminationRepository,
    private readonly grading: ExaminationGradingService,
  ) {}

  /** Roster + existing marks for one datesheet row (the marks-entry grid). */
  async getMarksSheet(examScheduleId: string, ability: AppAbility): Promise<MarksSheet> {
    const schedule = await this.repo.findScheduleById(examScheduleId);
    if (!schedule) throw new BusinessException(ErrorCode.EXAM_NOT_FOUND, 'Schedule not found');
    const exam = await this.requireExam(schedule.examId);
    this.assertMayReadMarks(ability, schedule.sectionId);
    const [roster, marks] = await Promise.all([
      this.repo.listSectionRoster(schedule.sectionId, exam.academicYearId),
      this.repo.findMarksBySchedule(examScheduleId),
    ]);
    const byStudent = new Map(marks.map((m) => [m.studentId, m]));
    const labels = await this.repo.resolveLabels({
      subjectIds: [],
      sectionIds: [],
      studentMembershipIds: roster.map((r) => r.membershipId),
      staffMembershipIds: [],
    });
    return {
      schedule,
      rows: roster.map((r) => {
        const mark = byStudent.get(r.membershipId);
        return {
          studentId: r.membershipId,
          studentProfileId: r.studentProfileId,
          rollNumber: r.rollNumber,
          name: labels.students[r.membershipId] ?? r.membershipId,
          obtainedMarks: numOrNull(mark?.obtainedMarks),
          isAbsent: mark?.isAbsent ?? false,
          isExempted: mark?.isExempted ?? false,
          remarks: mark?.remarks ?? null,
        };
      }),
    };
  }

  /** The sections of the active academic year whose marks the caller may read. */
  async marksSections(ability: AppAbility): Promise<YearSectionRow[]> {
    return (await this.repo.listActiveYearSections()).filter((section) =>
      ability.can('read_marks', subject('Exam', { sectionId: section.sectionId })),
    );
  }

  /** The papers of the exams in marks entry that the caller may enter marks for. */
  async marksEntryTasks(ability: AppAbility): Promise<MarksEntryTask[]> {
    const papers = (await this.repo.listOpenMarksPapers()).filter((paper) =>
      ability.can(
        'enter_marks',
        subject('Exam', { sectionSubject: sectionSubjectKey(paper.sectionId, paper.subjectId) }),
      ),
    );
    if (papers.length === 0) return [];
    const [entered, students] = await Promise.all([
      this.repo.countEnteredMarks(papers.map((paper) => paper.examScheduleId)),
      this.repo.countSectionStudents([...new Set(papers.map((paper) => paper.sectionId))]),
    ]);
    const enteredByPaper = new Map(entered.map((row) => [row.examScheduleId, row.entered]));
    const studentsBySection = new Map(
      students.map((row) => [`${row.sectionId}:${row.academicYearId}`, row.students]),
    );
    return papers.map((paper) => ({
      examScheduleId: paper.examScheduleId,
      examId: paper.examId,
      examName: paper.examName,
      examType: paper.examType,
      sectionId: paper.sectionId,
      sectionLabel: paper.sectionLabel,
      sectionName: paper.sectionName,
      standardName: paper.standardName,
      subjectId: paper.subjectId,
      subjectName: paper.subjectName,
      component: paper.component,
      maxMarks: Number(paper.maxMarks),
      passMarks: paper.passMarks === null ? null : Number(paper.passMarks),
      studentCount: studentsBySection.get(`${paper.sectionId}:${paper.academicYearId}`) ?? 0,
      enteredCount: enteredByPaper.get(paper.examScheduleId) ?? 0,
    }));
  }

  /**
   * Bulk-enter marks for an exam. Only allowed while the exam is in MARKS_ENTRY;
   * every mark is validated against its schedule's max (and non-negative).
   */
  async enterMarks(
    examId: string,
    marks: UpsertExamMarkData[],
    ability: AppAbility,
  ): Promise<ExamMarkRecord[]> {
    const exam = await this.requireExam(examId);
    this.assertMarksEntryOpen(exam);
    const schedules = await this.repo.findSchedulesByExam(examId);
    const scheduleById = new Map(schedules.map((s) => [s.id, s]));
    for (const m of marks) {
      const schedule = scheduleById.get(m.examScheduleId);
      if (!schedule) {
        throw new BusinessException(
          ErrorCode.EXAM_INVALID_CONFIG,
          'Schedule does not belong to this exam',
        );
      }
      this.assertMayEnterMarks(ability, schedule);
      const max = Number(schedule.maxMarks);
      if (m.obtainedMarks != null && (m.obtainedMarks < 0 || m.obtainedMarks > max)) {
        throw new BusinessException(
          ErrorCode.EXAM_MARKS_OUT_OF_RANGE,
          `Marks ${m.obtainedMarks} out of range 0–${max}`,
        );
      }
    }
    // Every row before the first write: a mark for a student outside the paper's section, or
    // of another institute, must not be stored and must not let earlier rows through.
    await this.assertStudentsOnRoster(
      exam.academicYearId,
      marks.map((m) => ({
        sectionId: scheduleById.get(m.examScheduleId)?.sectionId,
        studentId: m.studentId,
      })),
    );
    return this.repo.upsertMarks(marks);
  }

  /** Refuses a paper of a subject the caller does not teach in its section (ROV-339). */
  private assertMayEnterMarks(
    ability: AppAbility,
    paper: Pick<ExamScheduleRecord, 'sectionId' | 'subjectId'> | null,
  ): void {
    const record = subject('Exam', {
      sectionSubject: paper && sectionSubjectKey(paper.sectionId, paper.subjectId),
    });
    if (!ability.can('enter_marks', record)) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'Not authorized to enter marks for this subject in this section',
      );
    }
  }

  /** Refuses the marks of a section the caller may not read (PD-16). */
  private assertMayReadMarks(ability: AppAbility, sectionId: string): void {
    if (!ability.can('read_marks', subject('Exam', { sectionId }))) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        'Not authorized to read the marks of this section',
      );
    }
  }

  private assertMarksEntryOpen(exam: ExamRecord): void {
    if (exam.status !== 'MARKS_ENTRY') {
      throw new BusinessException(
        ErrorCode.EXAM_NOT_IN_MARKS_ENTRY,
        `Exam is ${exam.status}; open marks entry first`,
      );
    }
  }

  /** Each student must be enrolled in the section their row is for, in the exam's year. */
  private async assertStudentsOnRoster(
    academicYearId: string,
    rows: { sectionId: string | undefined; studentId: string }[],
  ): Promise<void> {
    const rosters = new Map<string, Set<string>>();
    for (const row of rows) {
      if (!row.sectionId) {
        throw new BusinessException(ErrorCode.EXAM_SCHEDULE_NOT_FOUND, 'Datesheet row not found');
      }
      let roster = rosters.get(row.sectionId);
      if (!roster) {
        const students = await this.repo.listSectionRoster(row.sectionId, academicYearId);
        roster = new Set(students.map((student) => student.membershipId));
        rosters.set(row.sectionId, roster);
      }
      if (!roster.has(row.studentId)) {
        throw new BusinessException(
          ErrorCode.STUDENT_NOT_FOUND,
          'Student is not in the section of this paper',
        );
      }
    }
  }

  /** The results of an exam in one section, for a caller who may read that section's marks. */
  async computeSectionResults(
    examId: string,
    sectionId: string,
    ability: AppAbility,
  ): Promise<StudentExamResult[]> {
    const exam = await this.requireExam(examId);
    this.assertMayReadMarks(ability, sectionId);
    return this.sectionResults(exam, sectionId);
  }

  /**
   * The results of an exam in one section, with no row check: report-card generation, whose
   * operation requires `manage ReportCard`, aggregates them.
   */
  async computeSectionResultsForReportCard(
    examId: string,
    sectionId: string,
  ): Promise<StudentExamResult[]> {
    return this.sectionResults(await this.requireExam(examId), sectionId);
  }

  /**
   * Compute the full result set for an exam + section: per-subject aggregation
   * (theory/practical/internal), grade from the exam's scheme, GPA, overall
   * pass/fail, and dense rank by aggregate percentage.
   */
  private async sectionResults(exam: ExamRecord, sectionId: string): Promise<StudentExamResult[]> {
    const bands = await this.resolveBands(exam);

    const [schedules, marks, roster] = await Promise.all([
      this.repo.findSchedulesByExamSection(exam.id, sectionId),
      this.repo.findMarksByExamSection(exam.id, sectionId),
      this.repo.listSectionRoster(sectionId, exam.academicYearId),
    ]);

    const subjectIds = [...new Set(schedules.map((s) => s.subjectId))];
    const labels = await this.repo.resolveLabels({
      subjectIds,
      sectionIds: [],
      studentMembershipIds: roster.map((r) => r.membershipId),
      staffMembershipIds: [],
    });

    // (scheduleId, studentId) → mark
    const markIndex = new Map<string, ExamMarkRecord>();
    for (const m of marks) markIndex.set(`${m.examScheduleId}:${m.studentId}`, m);

    // subjectId → its schedule rows (components)
    const schedulesBySubject = new Map<string, ExamScheduleRecord[]>();
    for (const s of schedules) {
      const list = schedulesBySubject.get(s.subjectId) ?? [];
      list.push(s);
      schedulesBySubject.set(s.subjectId, list);
    }

    const results: StudentExamResult[] = roster.map((student) => {
      const subjects: SubjectResultRow[] = [...schedulesBySubject.entries()].map(
        ([subjectId, rows]) => {
          const components: ComponentResultRow[] = rows.map((row) => {
            const mark = markIndex.get(`${row.id}:${student.membershipId}`);
            return {
              component: row.component,
              maxMarks: Number(row.maxMarks),
              passMarks: row.passMarks === null ? null : Number(row.passMarks),
              obtainedMarks: numOrNull(mark?.obtainedMarks),
              isAbsent: mark?.isAbsent ?? false,
              isExempted: mark?.isExempted ?? false,
            };
          });
          const r = this.grading.subjectResult(components, bands);
          return {
            components,
            subjectId,
            subjectName: labels.subjects[subjectId] ?? subjectId,
            maxMarks: r.maxMarks,
            obtainedMarks: r.obtainedMarks,
            percentage: r.percentage,
            grade: r.grade,
            gradePoint: r.gradePoint,
            isAbsent: r.isAbsent,
            isExempted: r.isExempted,
            isPassing: r.isPassing,
          };
        },
      );
      const maxMarks = subjects.reduce((s, x) => s + x.maxMarks, 0);
      const obtainedMarks = subjects.reduce((s, x) => s + x.obtainedMarks, 0);
      return {
        studentId: student.membershipId,
        studentProfileId: student.studentProfileId,
        rollNumber: student.rollNumber,
        name: labels.students[student.membershipId] ?? student.membershipId,
        subjects,
        maxMarks,
        obtainedMarks,
        percentage: this.grading.percentage(obtainedMarks, maxMarks),
        gpa: this.grading.gpa(subjects.map((s) => s.gradePoint)),
        resultStatus: this.grading.overallResult(subjects),
        rank: null,
      };
    });

    const ranks = this.grading.denseRank(
      results.map((r) => ({ id: r.studentId, value: r.percentage })),
    );
    for (const r of results) r.rank = ranks.get(r.studentId) ?? null;
    results.sort((a, b) => b.percentage - a.percentage);
    return results;
  }

  /**
   * Bulk-enter NEP topic-wise competency assessments, only while the exam is in MARKS_ENTRY
   * and for topics of the paper's own subject.
   */
  async upsertTopicAssessments(
    data: UpsertTopicAssessmentData[],
    ability: AppAbility,
  ): Promise<ExamTopicAssessmentRecord[]> {
    await assertExamRefs(this.repo, {
      scheduleIds: data.map((row) => row.examScheduleId),
      subjectTopicIds: data.map((row) => row.subjectTopicId),
    });
    // Rosters per paper: the section of the schedule, in the year of its exam.
    const yearBySchedule = new Map<
      string,
      { sectionId: string; subjectId: string; academicYearId: string }
    >();
    for (const scheduleId of new Set(data.map((row) => row.examScheduleId))) {
      const schedule = await this.repo.findScheduleById(scheduleId);
      const exam = schedule ? await this.repo.findExamById(schedule.examId) : null;
      if (!schedule || !exam) {
        throw new BusinessException(ErrorCode.EXAM_SCHEDULE_NOT_FOUND, 'Datesheet row not found');
      }
      this.assertMayEnterMarks(ability, schedule);
      this.assertMarksEntryOpen(exam);
      yearBySchedule.set(scheduleId, {
        sectionId: schedule.sectionId,
        subjectId: schedule.subjectId,
        academicYearId: exam.academicYearId,
      });
    }
    const topics = await this.repo.listSubjectTopicsForSubjects(
      [...yearBySchedule.values()].map((paper) => paper.subjectId),
    );
    const subjectByTopic = new Map(topics.map((topic) => [topic.id, topic.subjectId]));
    const byYear = new Map<string, { sectionId: string; studentId: string }[]>();
    for (const row of data) {
      const paper = yearBySchedule.get(row.examScheduleId);
      if (!paper) continue;
      if (subjectByTopic.get(row.subjectTopicId) !== paper.subjectId) {
        throw new BusinessException(ErrorCode.NOT_FOUND, 'Subject topic not found');
      }
      const rows = byYear.get(paper.academicYearId) ?? [];
      rows.push({ sectionId: paper.sectionId, studentId: row.studentId });
      byYear.set(paper.academicYearId, rows);
    }
    for (const [academicYearId, rows] of byYear) {
      await this.assertStudentsOnRoster(academicYearId, rows);
    }
    return this.repo.upsertTopicAssessments(data);
  }

  /** Bulk-enter co-scholastic grades for a term. */
  async upsertCoScholasticAssessments(
    data: UpsertCoScholasticAssessmentData[],
    ability: AppAbility,
  ): Promise<CoScholasticAssessmentRecord[]> {
    // A grade of no subject: a rule on (section, subject) pairs admits none of them.
    this.assertMayEnterMarks(ability, null);
    await assertExamRefs(this.repo, {
      coScholasticAreaIds: data.map((row) => row.coScholasticAreaId),
      examTermIds: data.map((row) => row.examTermId),
      studentIds: data.map((row) => row.studentId),
    });
    return this.repo.upsertCoScholasticAssessments(data);
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private async requireExam(examId: string): Promise<ExamRecord> {
    const exam = await this.repo.findExamById(examId);
    if (!exam) throw new BusinessException(ErrorCode.EXAM_NOT_FOUND, `Exam ${examId} not found`);
    return exam;
  }

  /** Resolve the exam's grade bands: its scheme, else the default SCHOLASTIC scheme. */
  private async resolveBands(exam: ExamRecord): Promise<GradeBandInput[]> {
    let schemeId = exam.gradingSchemeId;
    if (!schemeId) {
      const def = await this.repo.findDefaultScheme('SCHOLASTIC');
      schemeId = def?.id ?? null;
    }
    if (!schemeId) return [];
    return toBandInputs(await this.repo.findBands(schemeId));
  }
}

function numOrNull(v: number | null | undefined): number | null {
  return v ?? null;
}

function toBandInputs(bands: GradeBandRecord[]): GradeBandInput[] {
  return bands.map((b) => ({
    grade: b.grade,
    minPercent: numOrNull(b.minPercent),
    maxPercent: numOrNull(b.maxPercent),
    gradePoint: numOrNull(b.gradePoint),
    isPassing: b.isPassing,
    descriptor: b.descriptor,
  }));
}
