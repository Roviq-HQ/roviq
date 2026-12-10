import { describe, expect, it } from 'vitest';
import { ExaminationGradingService, type GradeBandInput } from '../examination-grading.service.ts';

// CBSE-style scholastic bands.
const BANDS: GradeBandInput[] = [
  {
    grade: 'A1',
    minPercent: 91,
    maxPercent: 100,
    gradePoint: 10,
    isPassing: true,
    descriptor: 'Outstanding',
  },
  {
    grade: 'A2',
    minPercent: 81,
    maxPercent: 90.99,
    gradePoint: 9,
    isPassing: true,
    descriptor: 'Excellent',
  },
  {
    grade: 'B1',
    minPercent: 71,
    maxPercent: 80.99,
    gradePoint: 8,
    isPassing: true,
    descriptor: 'Very Good',
  },
  {
    grade: 'C1',
    minPercent: 33,
    maxPercent: 70.99,
    gradePoint: 6,
    isPassing: true,
    descriptor: 'Fair',
  },
  {
    grade: 'E',
    minPercent: 0,
    maxPercent: 32.99,
    gradePoint: 0,
    isPassing: false,
    descriptor: 'Needs Improvement',
  },
];

describe('ExaminationGradingService', () => {
  const svc = new ExaminationGradingService();

  it('computes percentage with 2dp rounding', () => {
    expect(svc.percentage(45, 50)).toBe(90);
    expect(svc.percentage(1, 3)).toBe(33.33);
    expect(svc.percentage(0, 0)).toBe(0);
  });

  it('resolves the grade band for a percentage (inclusive bounds)', () => {
    expect(svc.gradeForPercent(BANDS, 95)?.grade).toBe('A1');
    expect(svc.gradeForPercent(BANDS, 91)?.grade).toBe('A1');
    expect(svc.gradeForPercent(BANDS, 32)?.grade).toBe('E');
    expect(svc.gradeForPercent(BANDS, 70.5)?.grade).toBe('C1');
  });

  it('aggregates subject components, excluding exempted and summing maxima', () => {
    const result = svc.subjectResult(
      [
        { maxMarks: 70, obtainedMarks: 63, isAbsent: false, isExempted: false }, // theory
        { maxMarks: 30, obtainedMarks: 27, isAbsent: false, isExempted: false }, // practical
        { maxMarks: 20, obtainedMarks: 0, isAbsent: false, isExempted: true }, // exempted internal
      ],
      BANDS,
    );
    expect(result.maxMarks).toBe(100);
    expect(result.obtainedMarks).toBe(90);
    expect(result.percentage).toBe(90);
    expect(result.grade).toBe('A2');
    expect(result.gradePoint).toBe(9);
    expect(result.isPassing).toBe(true);
    expect(result.isAbsent).toBe(false);
  });

  it('marks a subject absent when all counted components are absent', () => {
    const result = svc.subjectResult(
      [{ maxMarks: 100, obtainedMarks: null, isAbsent: true, isExempted: false }],
      BANDS,
    );
    expect(result.isAbsent).toBe(true);
    expect(result.grade).toBeNull();
    expect(result.isPassing).toBe(false);
  });

  it('computes a weighted term percentage, counting an absent exam as zero with its weight', () => {
    const agg = svc.weightedTermPercentage([
      { percentage: 80, weight: 10, isAbsent: false, isExempted: false }, // unit test
      { percentage: 90, weight: 90, isAbsent: false, isExempted: false }, // term exam
    ]);
    // (80*10 + 90*90) / 100 = 89
    expect(agg.percentage).toBe(89);
    expect(agg.isAbsent).toBe(false);

    const withAbsent = svc.weightedTermPercentage([
      { percentage: 0, weight: 10, isAbsent: true, isExempted: false },
      { percentage: 90, weight: 90, isAbsent: false, isExempted: false },
    ]);
    // (0*10 + 90*90) / 100 = 81
    expect(withAbsent.percentage).toBe(81);
  });

  describe('weightedTermPercentage with a missed exam', () => {
    const sat = { percentage: 80, weight: 1, isAbsent: false, isExempted: false };
    const missed = { percentage: 0, weight: 1, isAbsent: true, isExempted: false };

    it('should count the third of three equal exams, missed, as zero', () => {
      expect(svc.weightedTermPercentage([sat, sat, missed])).toEqual({
        percentage: 53.33,
        isAbsent: false,
        isExempted: false,
      });
    });

    it('should still leave an exempted exam out beside a missed one', () => {
      expect(
        svc.weightedTermPercentage([sat, missed, { ...sat, percentage: 0, isExempted: true }]),
      ).toEqual({ percentage: 40, isAbsent: false, isExempted: false });
    });

    it('should give 0 and absent when every exam of the term was missed', () => {
      expect(svc.weightedTermPercentage([missed, missed, { ...missed, weight: 3 }])).toEqual({
        percentage: 0,
        isAbsent: true,
        isExempted: false,
      });
    });

    it('should agree with the exam result when the student sat one exam and missed none', () => {
      const exam = svc.subjectResult(
        [{ maxMarks: 80, obtainedMarks: 61, isAbsent: false, isExempted: false }],
        BANDS,
      );
      expect(
        svc.weightedTermPercentage([
          { percentage: exam.percentage, weight: 100, isAbsent: false, isExempted: false },
        ]),
      ).toEqual({ percentage: exam.percentage, isAbsent: false, isExempted: false });
    });
  });

  it('computes GPA as the mean of grade points', () => {
    expect(svc.gpa([10, 9, 8])).toBe(9);
    expect(svc.gpa([10, null, 8])).toBe(9);
    expect(svc.gpa([null])).toBeNull();
  });

  it('dense-ranks students by value with shared ranks for ties', () => {
    const ranks = svc.denseRank([
      { id: 's1', value: 95 },
      { id: 's2', value: 90 },
      { id: 's3', value: 90 },
      { id: 's4', value: 85 },
    ]);
    expect(ranks.get('s1')).toBe(1);
    expect(ranks.get('s2')).toBe(2);
    expect(ranks.get('s3')).toBe(2);
    expect(ranks.get('s4')).toBe(3); // dense — not 4
  });

  it('derives the overall result from per-subject pass flags', () => {
    expect(svc.overallResult([{ isPassing: true, isAbsent: false, isExempted: false }])).toBe(
      'PASS',
    );
    expect(
      svc.overallResult([
        { isPassing: true, isAbsent: false, isExempted: false },
        { isPassing: false, isAbsent: false, isExempted: false },
      ]),
    ).toBe('COMPARTMENT');
    expect(
      svc.overallResult([
        { isPassing: false, isAbsent: false, isExempted: false },
        { isPassing: false, isAbsent: false, isExempted: false },
        { isPassing: false, isAbsent: false, isExempted: false },
      ]),
    ).toBe('FAIL');
    expect(svc.overallResult([{ isPassing: false, isAbsent: true, isExempted: false }])).toBe(
      'ABSENT',
    );
  });

  // ROV-410: as the boards do, a missed paper is a subject not passed.
  // A subject in which every component is exempted has nothing to count (ROV-410 follow-up).
  describe('a subject with every component exempted', () => {
    const exempt = { maxMarks: 100, obtainedMarks: null, isAbsent: false, isExempted: true };
    const passed = { isPassing: true, isAbsent: false, isExempted: false };
    const missed = { isPassing: false, isAbsent: true, isExempted: false };
    const exempted = svc.subjectResult([exempt, { ...exempt, maxMarks: 30 }], BANDS);

    it('should have nothing to count: no grade, no grade point, not absent', () => {
      expect(exempted).toEqual({
        maxMarks: 0,
        obtainedMarks: 0,
        percentage: 0,
        isAbsent: false,
        isExempted: true,
        grade: null,
        gradePoint: null,
        descriptor: null,
        isPassing: false,
      });
    });

    it('should grade a subject with one of two components exempted on the other', () => {
      const result = svc.subjectResult(
        [{ maxMarks: 70, obtainedMarks: 63, isAbsent: false, isExempted: false }, exempt],
        BANDS,
      );
      expect(result).toMatchObject({
        maxMarks: 70,
        percentage: 90,
        grade: 'A2',
        isExempted: false,
      });
    });

    it.each([
      {
        when: 'four passed',
        subjects: [exempted, passed, passed, passed, passed],
        expected: 'PASS',
      },
      { when: 'one missed', subjects: [exempted, passed, passed, missed], expected: 'COMPARTMENT' },
      { when: 'every other subject missed', subjects: [exempted, missed], expected: 'ABSENT' },
      { when: 'nothing else', subjects: [exempted, exempted], expected: 'PENDING' },
    ] as const)(
      'should be $expected with an exempted subject and $when',
      ({ subjects, expected }) => {
        expect(svc.overallResult([...subjects])).toBe(expected);
      },
    );

    it('should leave an exempted exam out of the term weight, and be exempted when all are', () => {
      const term = svc.weightedTermPercentage([
        { percentage: 0, weight: 50, isAbsent: false, isExempted: true },
        { percentage: 80, weight: 50, isAbsent: false, isExempted: false },
      ]);
      expect(term).toEqual({ percentage: 80, isAbsent: false, isExempted: false });
      expect(
        svc.weightedTermPercentage([
          { percentage: 0, weight: 50, isAbsent: false, isExempted: true },
        ]),
      ).toEqual({ percentage: 0, isAbsent: false, isExempted: true });
    });
  });

  describe('overallResult with missed subjects (ROV-410)', () => {
    const passed = { isPassing: true, isAbsent: false, isExempted: false };
    const failed = { isPassing: false, isAbsent: false, isExempted: false };
    const missed = { isPassing: false, isAbsent: true, isExempted: false };

    it.each([
      {
        when: 'passes four and misses one',
        subjects: [passed, passed, passed, passed, missed],
        expected: 'COMPARTMENT',
      },
      {
        when: 'misses two and passes the rest',
        subjects: [passed, passed, passed, missed, missed],
        expected: 'COMPARTMENT',
      },
      {
        when: 'misses three',
        subjects: [passed, passed, missed, missed, missed],
        expected: 'FAIL',
      },
      {
        when: 'misses one and fails two',
        subjects: [passed, passed, missed, failed, failed],
        expected: 'FAIL',
      },
      { when: 'misses every subject', subjects: [missed, missed, missed], expected: 'ABSENT' },
      { when: 'passes every subject', subjects: [passed, passed, passed], expected: 'PASS' },
      { when: 'has no subjects', subjects: [], expected: 'PENDING' },
    ] as const)('should be $expected when the student $when', ({ subjects, expected }) => {
      expect(svc.overallResult([...subjects])).toBe(expected);
    });
  });

  it('validates scholastic bands cover 0–100 without gaps or overlaps', () => {
    expect(() => svc.assertValidScholasticBands(BANDS)).not.toThrow();
    expect(() =>
      svc.assertValidScholasticBands([
        {
          grade: 'A',
          minPercent: 50,
          maxPercent: 100,
          gradePoint: 10,
          isPassing: true,
          descriptor: null,
        },
      ]),
    ).toThrow(); // does not start at 0
    expect(() =>
      svc.assertValidScholasticBands([
        {
          grade: 'A',
          minPercent: 50,
          maxPercent: 100,
          gradePoint: 10,
          isPassing: true,
          descriptor: null,
        },
        {
          grade: 'B',
          minPercent: 0,
          maxPercent: 60,
          gradePoint: 5,
          isPassing: true,
          descriptor: null,
        },
      ]),
    ).toThrow(); // overlap
    // Co-scholastic (no percents) is skipped.
    expect(() =>
      svc.assertValidScholasticBands([
        {
          grade: 'A',
          minPercent: null,
          maxPercent: null,
          gradePoint: null,
          isPassing: true,
          descriptor: null,
        },
      ]),
    ).not.toThrow();
  });
});
