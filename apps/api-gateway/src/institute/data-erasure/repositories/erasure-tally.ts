import { ERASURE_ROW_KEYS, type ErasureReport, type ErasureReportItem } from '@roviq/common-types';
import type { DrizzleDB } from '@roviq/database';
import { ERASERS, type ErasureSubject, otherRoleHere } from '../erasers.ts';
import { EMPTY_REPORT, withOutcome } from '../erasure-report.ts';

/**
 * What erasing every row would erase and keep now: the erasers' own counts, in the institute's
 * transaction. The student is one the caller has read there.
 */
export async function tallyErasure(
  tx: DrizzleDB,
  student: Omit<ErasureSubject, 'sharedHere'>,
): Promise<ErasureReportItem[]> {
  const subject = { ...student, sharedHere: await otherRoleHere(tx, student) };
  let report: ErasureReport = EMPTY_REPORT;
  for (const key of ERASURE_ROW_KEYS) {
    for (const [index, step] of ERASERS[key].entries()) {
      report = withOutcome(report, key, await step.count(tx, subject), index === 0);
    }
  }
  return report.items;
}
