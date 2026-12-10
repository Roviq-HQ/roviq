import { ErrorCode, type ExamStatus } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExaminationGradingService } from '../examination-grading.service.ts';
import type {
  ExaminationMarksService,
  StudentExamResult,
  SubjectResultRow,
} from '../examination-marks.service.ts';
import { ReportCardGenerationService } from '../report-card-generation.service.ts';
import { assessmentsText } from '../report-card-pdf.service.ts';
import type { ExaminationRepository } from '../repositories/examination.repository.ts';
import type {
  ExamRecord,
  ReportCardRecord,
  UpsertReportCardInstanceData,
} from '../repositories/types.ts';

const CARD: ReportCardRecord = {
  id: 'card-1',
  tenantId: 'tenant-1',
  academicYearId: 'year-1',
  examTermId: 'term-1',
  name: { en: 'Term 1 Report Card' },
  gradingSchemeId: 'scheme-1',
  includeAttendance: false,
  includeCoScholastic: false,
  includeTopicWise: false,
  status: 'DRAFT',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function exam(id: string, name: string, status: ExamStatus = 'LOCKED'): ExamRecord {
  return {
    id,
    tenantId: 'tenant-1',
    academicYearId: 'year-1',
    examTermId: 'term-1',
    name: { en: name },
    type: 'UNIT_TEST',
    gradingSchemeId: 'scheme-1',
    status,
    startDate: null,
    endDate: null,
    weightInTerm: 50,
    description: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function subject(
  subjectId: string,
  percentage: number,
  flags: { isAbsent?: boolean; isExempted?: boolean } = {},
): SubjectResultRow {
  return {
    components: [],
    subjectId,
    subjectName: subjectId,
    maxMarks: 100,
    obtainedMarks: percentage,
    percentage,
    grade: null,
    gradePoint: null,
    isAbsent: flags.isAbsent ?? false,
    isExempted: flags.isExempted ?? false,
    isPassing: false,
  };
}

function result(subjects: SubjectResultRow[]): StudentExamResult {
  return {
    studentId: 'membership-1',
    studentProfileId: 'profile-1',
    rollNumber: '1',
    name: 'Student',
    subjects,
    maxMarks: 0,
    obtainedMarks: 0,
    percentage: 0,
    gpa: null,
    resultStatus: 'PENDING',
    rank: null,
  };
}

describe('ReportCardGenerationService term figure', () => {
  let repo: ExaminationRepository;
  let marks: ExaminationMarksService;
  let service: ReportCardGenerationService;
  let resultsByExam: Map<string, StudentExamResult[]>;

  beforeEach(() => {
    resultsByExam = new Map();
    repo = createMock<ExaminationRepository>({
      findReportCardById: vi.fn(async () => CARD),
      findBands: vi.fn(async () => []),
      findExamTermById: vi.fn(async () => null),
      listExamsInTerm: vi.fn(async () => [
        exam('exam-1', 'Unit Test 1'),
        exam('exam-2', 'Unit Test 2'),
      ]),
      listSectionRoster: vi.fn(async () => [
        {
          studentProfileId: 'profile-1',
          membershipId: 'membership-1',
          rollNumber: '1',
          firstName: { en: 'Asha' },
          lastName: null,
        },
      ]),
      upsertReportCardInstances: vi.fn(async () => []),
      setReportCardStatus: vi.fn(async () => CARD),
    });
    marks = createMock<ExaminationMarksService>({
      computeSectionResultsForReportCard: vi.fn(
        async (examId: string) => resultsByExam.get(examId) ?? [],
      ),
    });
    service = new ReportCardGenerationService(repo, marks, new ExaminationGradingService());
  });

  async function generated(): Promise<UpsertReportCardInstanceData> {
    await service.generate('card-1', 'section-1');
    const [[rows]] = vi.mocked(repo.upsertReportCardInstances).mock.calls;
    return rows[0];
  }

  function line(
    subjectId: string,
    percentage: number,
    exams: Array<{ examName: string; percentage: number; weight: number; isAbsent: boolean }>,
    flags: { isAbsent?: boolean; isExempted?: boolean } = {},
  ) {
    return {
      subjectId,
      subjectName: subjectId,
      percentage,
      grade: null,
      gradePoint: null,
      isAbsent: flags.isAbsent ?? false,
      isExempted: flags.isExempted ?? false,
      isPassing: false,
      exams,
      topics: [],
    };
  }

  const UT1 = { examName: 'Unit Test 1', weight: 50 };
  const UT2 = { examName: 'Unit Test 2', weight: 50 };
  const sat = (percentage: number) => ({ percentage, isAbsent: false });
  const missed = { percentage: 0, isAbsent: true };

  it('should count a missed exam as zero and leave out an exam with no paper of the subject', async () => {
    resultsByExam.set('exam-1', [result([subject('maths', 80), subject('science', 80)])]);
    resultsByExam.set('exam-2', [result([subject('maths', 0, { isAbsent: true })])]);

    const row = await generated();

    const mathsExams = [
      { ...UT1, ...sat(80) },
      { ...UT2, ...missed },
    ];
    expect(row.payload.subjects).toEqual([
      line('maths', 40, mathsExams),
      line('science', 80, [{ ...UT1, ...sat(80) }]),
    ]);
    expect(row.percentage).toBe(60);
    expect(assessmentsText(mathsExams)).toBe('Unit Test 1: 80%, Unit Test 2: AB');
  });

  it('should leave an exempted exam out of the term figure', async () => {
    resultsByExam.set('exam-1', [result([subject('maths', 80)])]);
    resultsByExam.set('exam-2', [result([subject('maths', 0, { isExempted: true })])]);

    const row = await generated();

    expect(row.payload.subjects).toEqual([
      line('maths', 80, [
        { ...UT1, ...sat(80) },
        { ...UT2, ...sat(0) },
      ]),
    ]);
  });

  it('should give 0 and absent to a subject the student missed in every exam', async () => {
    resultsByExam.set('exam-1', [result([subject('maths', 0, { isAbsent: true })])]);
    resultsByExam.set('exam-2', [result([subject('maths', 0, { isAbsent: true })])]);

    const row = await generated();

    expect(row.payload.subjects).toEqual([
      line(
        'maths',
        0,
        [
          { ...UT1, ...missed },
          { ...UT2, ...missed },
        ],
        { isAbsent: true },
      ),
    ]);
    expect([row.percentage, row.resultStatus]).toEqual([0, 'ABSENT']);
  });
});

describe('ReportCardGenerationService marks entry of the term', () => {
  let repo: ExaminationRepository;
  let marks: ExaminationMarksService;
  let service: ReportCardGenerationService;

  function withExams(exams: ExamRecord[]) {
    repo = createMock<ExaminationRepository>({
      findReportCardById: vi.fn(async () => CARD),
      findBands: vi.fn(async () => []),
      findExamTermById: vi.fn(async () => null),
      listExamsInTerm: vi.fn(async () => exams),
      listSectionRoster: vi.fn(async () => [
        {
          studentProfileId: 'profile-1',
          membershipId: 'membership-1',
          rollNumber: '1',
          firstName: { en: 'Asha' },
          lastName: null,
        },
      ]),
      upsertReportCardInstances: vi.fn(async () => []),
      setReportCardStatus: vi.fn(async () => CARD),
    });
    marks = createMock<ExaminationMarksService>({
      computeSectionResultsForReportCard: vi.fn(async () => [result([subject('maths', 80)])]),
    });
    service = new ReportCardGenerationService(repo, marks, new ExaminationGradingService());
  }

  it.each(['MARKS_ENTRY', 'SCHEDULED'] as const)(
    'should refuse while an exam of the term is %s and write nothing',
    async (status) => {
      withExams([exam('exam-1', 'Unit Test 1'), exam('exam-2', 'Unit Test 2', status)]);

      await expect(service.generate('card-1', 'section-1')).rejects.toMatchObject({
        code: ErrorCode.REPORT_CARD_MARKS_ENTRY_OPEN,
        details: { examIds: 'exam-2' },
      });
      expect(repo.upsertReportCardInstances).not.toHaveBeenCalled();
      expect(repo.setReportCardStatus).not.toHaveBeenCalled();
      expect(repo.listSectionRoster).not.toHaveBeenCalled();
      expect(marks.computeSectionResultsForReportCard).not.toHaveBeenCalled();
    },
  );

  it('should name every exam whose marks entry is open', async () => {
    withExams([
      exam('exam-1', 'Unit Test 1', 'MARKS_ENTRY'),
      exam('exam-2', 'Unit Test 2', 'RESULTS_PUBLISHED'),
      exam('exam-3', 'Unit Test 3', 'SCHEDULED'),
    ]);

    await expect(service.generate('card-1', 'section-1')).rejects.toMatchObject({
      code: ErrorCode.REPORT_CARD_MARKS_ENTRY_OPEN,
      details: { examIds: 'exam-1,exam-3' },
    });
  });

  it('should generate once every counted exam has finished marks entry', async () => {
    withExams([exam('exam-1', 'Unit Test 1'), exam('exam-2', 'Unit Test 2', 'RESULTS_PUBLISHED')]);

    await service.generate('card-1', 'section-1');

    expect(repo.upsertReportCardInstances).toHaveBeenCalledTimes(1);
    expect(repo.setReportCardStatus).toHaveBeenCalledWith('card-1', 'GENERATED');
  });

  it('should not be held up by a draft or archived exam of the term', async () => {
    withExams([
      exam('exam-1', 'Unit Test 1'),
      exam('exam-2', 'Unit Test 2', 'DRAFT'),
      exam('exam-3', 'Unit Test 3', 'ARCHIVED'),
    ]);

    await service.generate('card-1', 'section-1');

    expect(marks.computeSectionResultsForReportCard).toHaveBeenCalledTimes(1);
    expect(marks.computeSectionResultsForReportCard).toHaveBeenCalledWith('exam-1', 'section-1');
    expect(repo.upsertReportCardInstances).toHaveBeenCalledTimes(1);
  });
});
