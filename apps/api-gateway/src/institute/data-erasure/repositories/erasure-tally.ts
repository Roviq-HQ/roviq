import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type InstituteContext,
} from '@roviq/common-types';
import { type DrizzleDB, mkAdminCtx, withAdmin, withTenant } from '@roviq/database';
import { ERASERS, type ErasureStep, type ErasureSubject, sharedWith } from '../erasers';
import { EMPTY_REPORT, withOutcome } from '../erasure-report';

/** A student the caller has read under their own context. */
export type ErasureStudent = Omit<ErasureSubject, 'sharedHere' | 'sharedAnywhere'>;

/**
 * What erasing every row would erase and keep now: the erasers' own counts, under the role each
 * one runs with. Nothing is written.
 */
export async function tallyErasure(
  db: DrizzleDB,
  ctx: InstituteContext,
  student: ErasureStudent,
): Promise<ErasureReportItem[]> {
  const counted = new Map<ErasureStep, Awaited<ReturnType<ErasureStep['count']>>>();
  const countAs = (as: ErasureStep['as']) => async (tx: DrizzleDB) => {
    const subject = { ...student, ...(await sharedWith(tx, student)) };
    for (const step of Object.values(ERASERS).flat()) {
      if (step.as === as) counted.set(step, await step.count(tx, subject));
    }
  };
  await withTenant(db, ctx, countAs('institute'));
  await withAdmin(db, mkAdminCtx('repository:data-erasure'), countAs('admin'));

  let report: ErasureReport = EMPTY_REPORT;
  for (const key of ERASURE_ROW_KEYS) {
    for (const [index, step] of ERASERS[key].entries()) {
      const tally = counted.get(step);
      if (tally) report = withOutcome(report, key, tally, index === 0);
    }
  }
  return report.items;
}
