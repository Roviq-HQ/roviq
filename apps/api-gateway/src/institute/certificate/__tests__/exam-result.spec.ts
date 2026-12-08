import { describe, expect, it } from 'vitest';
import { publishedResult } from '../exam-result.ts';
import type { PublishedExam } from '../repositories/student-academic-record.ts';

const band = (grade: string, minPercent: number, maxPercent: number, isPassing: boolean) => ({
  grade,
  minPercent,
  maxPercent,
  gradePoint: null,
  isPassing,
  descriptor: null,
});

const BANDS = [band('P', 33, 100, true), band('F', 0, 32.99, false)];

type Paper = PublishedExam['papers'][number];
const paper = (subjectId: string, mark: Partial<NonNullable<Paper['mark']>> | null): Paper => ({
  subjectId,
  maxMarks: 100,
  mark: mark && { obtainedMarks: null, isAbsent: false, isExempted: false, ...mark },
});

const exam = (papers: Paper[], bands: PublishedExam['bands'] = BANDS): PublishedExam => ({
  name: { en: 'Annual Exam' },
  yearLabel: '2025-26',
  papers,
  bands,
});

describe('publishedResult', () => {
  it('should be PASS when every subject passes', () => {
    expect(
      publishedResult(exam([paper('a', { obtainedMarks: 40 }), paper('b', { obtainedMarks: 90 })])),
    ).toBe('PASS');
  });

  it('should be COMPARTMENT up to two failed subjects and FAIL beyond', () => {
    const failed = ['a', 'b', 'c'].map((id) => paper(id, { obtainedMarks: 10 }));
    expect(publishedResult(exam([...failed.slice(0, 2), paper('d', { obtainedMarks: 80 })]))).toBe(
      'COMPARTMENT',
    );
    expect(publishedResult(exam(failed))).toBe('FAIL');
  });

  // ROV-410: a missed paper is a subject not passed, so the certificate never says "Passed".
  it('should be COMPARTMENT, not PASS, when the student missed one paper', () => {
    const passed = ['a', 'b', 'c'].map((id) => paper(id, { obtainedMarks: 80 }));
    expect(publishedResult(exam([...passed, paper('d', { isAbsent: true })]))).toBe('COMPARTMENT');
  });

  it('should be null when a paper has no mark', () => {
    const passed = paper('a', { obtainedMarks: 40 });
    expect(publishedResult(exam([passed, paper('b', null)]))).toBeNull();
    expect(publishedResult(exam([passed, paper('b', {})]))).toBeNull();
  });

  it('should be null when no grade band covers the percentage', () => {
    expect(publishedResult(exam([paper('a', { obtainedMarks: 40 })], []))).toBeNull();
  });

  it('should leave an exempted subject out', () => {
    expect(
      publishedResult(exam([paper('a', { obtainedMarks: 40 }), paper('b', { isExempted: true })])),
    ).toBe('PASS');
  });

  it('should be null when nothing is left to judge', () => {
    expect(publishedResult(exam([paper('a', { isExempted: true })]))).toBeNull();
    expect(publishedResult(exam([paper('a', { isAbsent: true })]))).toBeNull();
  });
});
