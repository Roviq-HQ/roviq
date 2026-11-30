import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type ErasureRowKey,
  type InstituteContext,
} from '@roviq/common-types';
import { type DrizzleDB, mkAdminCtx, withAdmin, withTenant } from '@roviq/database';
import {
  ERASERS,
  type ErasureStep,
  type ErasureSubject,
  type ErasureTally,
  sharedWith,
  UNCOUNTED_ROWS,
} from '../erasers';
import { EMPTY_REPORT, withOutcome } from '../erasure-report';

/** A student the caller has read under their own context. */
export type ErasureStudent = Omit<ErasureSubject, 'sharedHere' | 'sharedAnywhere'>;

/** A row without numbers: part of it is not counted for this caller. */
export interface ErasureTallyItem extends Omit<ErasureReportItem, 'erased' | 'kept'> {
  erased: number | null;
  kept: number | null;
}

type Tallies = Map<ErasureStep, ErasureTally>;

async function countSteps(
  tx: DrizzleDB,
  student: ErasureStudent,
  counted: Tallies,
  includes: (step: ErasureStep) => boolean,
): Promise<void> {
  const subject = { ...student, ...(await sharedWith(tx, student)) };
  for (const step of Object.values(ERASERS).flat()) {
    if (includes(step)) counted.set(step, await step.count(tx, subject));
  }
}

/**
 * What erasing every row would erase and keep now, exactly: the erasers' own counts, under the
 * role each one runs with. Only for who decides about a pending request of the student.
 */
export async function tallyErasure(
  db: DrizzleDB,
  ctx: InstituteContext,
  student: ErasureStudent,
): Promise<ErasureReportItem[]> {
  const counted: Tallies = new Map();
  await withTenant(db, ctx, (tx) =>
    countSteps(tx, student, counted, (step) => step.as === 'institute'),
  );
  await withAdmin(db, mkAdminCtx('repository:data-erasure'), (tx) =>
    countSteps(tx, student, counted, (step) => step.as === 'admin'),
  );
  return ERASURE_ROW_KEYS.map((key) => itemOf(key, counted));
}

/**
 * The same from the institute's own rows only. A row the person owns is not counted at all: the
 * institute's role reads it whoever put it there. Nor is one that depends on who asks.
 */
export async function tallyOwnRows(
  db: DrizzleDB,
  ctx: InstituteContext,
  student: Omit<ErasureStudent, 'guardianProfileId'>,
): Promise<ErasureTallyItem[]> {
  const counted: Tallies = new Map();
  await withTenant(db, ctx, (tx) =>
    countSteps(
      tx,
      { ...student, guardianProfileId: null },
      counted,
      (step) => !step.personal && !step.perRequest,
    ),
  );
  return ERASURE_ROW_KEYS.map((key) =>
    UNCOUNTED_ROWS.has(key)
      ? { key, erased: null, kept: null, reason: null }
      : itemOf(key, counted),
  );
}

function itemOf(key: ErasureRowKey, counted: Tallies): ErasureReportItem {
  let report: ErasureReport = EMPTY_REPORT;
  for (const [index, step] of ERASERS[key].entries()) {
    const tally = counted.get(step);
    if (!tally) throw new Error(`${key} was not counted`);
    report = withOutcome(report, key, tally, index === 0);
  }
  return report.items[0] ?? { key, erased: 0, kept: 0, reason: null };
}
