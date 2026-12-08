import type { ResultStatus } from '@roviq/common-types';
import {
  ExaminationGradingService,
  type SubjectOutcome,
} from '../examination/examination-grading.service.ts';
import type { PublishedExam } from './repositories/student-academic-record.ts';

const grading = new ExaminationGradingService();

/**
 * The result of a published examination by the rules of the examination module. Null when it
 * cannot be told: a paper with no mark, or a percentage no grade band covers. The module counts
 * those as a fail, which a certificate must not state.
 */
export function publishedResult(exam: PublishedExam): ResultStatus | null {
  const bySubject = new Map<string, PublishedExam['papers'][number][]>();
  for (const paper of exam.papers) {
    const list = bySubject.get(paper.subjectId);
    if (list) list.push(paper);
    else bySubject.set(paper.subjectId, [paper]);
  }

  const results: SubjectOutcome[] = [];
  for (const papers of bySubject.values()) {
    const components = [];
    for (const { mark, maxMarks } of papers) {
      if (!mark) return null;
      if (mark.isExempted) continue;
      if (mark.obtainedMarks === null && !mark.isAbsent) return null;
      components.push({ maxMarks, ...mark });
    }
    if (components.length === 0) continue;
    const result = grading.subjectResult(components, [...exam.bands]);
    if (!result.isAbsent && result.grade === null) return null;
    results.push(result);
  }

  const overall = grading.overallResult(results);
  return overall === 'PENDING' || overall === 'ABSENT' ? null : overall;
}
