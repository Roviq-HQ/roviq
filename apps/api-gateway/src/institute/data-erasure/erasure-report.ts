import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type ErasureRowKey,
} from '@roviq/common-types';
import { type ErasureTally, PERSONAL_ROWS } from './erasers';

export const EMPTY_REPORT: ErasureReport = { items: [], filesRemoved: 0, filesKept: 0 };

/** Erased counts add up over steps and retries; what was kept is what the last run found. */
export function withOutcome(
  report: ErasureReport,
  key: ErasureRowKey,
  done: ErasureTally,
  first: boolean,
): ErasureReport {
  const before = report.items.find((item) => item.key === key);
  const kept = (first ? 0 : (before?.kept ?? 0)) + done.kept;
  const item: ErasureReportItem = {
    key,
    erased: (before?.erased ?? 0) + done.erased,
    kept,
    reason: kept > 0 ? (done.reason ?? before?.reason ?? null) : null,
  };
  return { ...report, items: [...report.items.filter((other) => other.key !== key), item] };
}

/** The finished report names every row of the catalog, in its order. */
export function withUnticked(
  report: ErasureReport,
  items: readonly ErasureRowKey[],
): ErasureReport {
  return {
    ...report,
    items: ERASURE_ROW_KEYS.map(
      (key) =>
        report.items.find((item) => item.key === key) ?? {
          key,
          erased: 0,
          kept: 0,
          reason: items.includes(key) ? null : ('SETUP' as const),
        },
    ),
  };
}

/** A report as a reader may see it; null where the number is not for them. */
export interface ErasureReportView {
  items: (Omit<ErasureReportItem, 'erased' | 'kept'> & {
    erased: number | null;
    kept: number | null;
  })[];
  filesRemoved: number | null;
  filesKept: number | null;
}

/**
 * The report without what depends on the person's other records: no number for a row that holds
 * records of the person, nor for files, and nothing named as shared.
 */
export function withoutOtherRecords(report: ErasureReport): ErasureReportView {
  return {
    items: report.items.map((item) =>
      PERSONAL_ROWS.has(item.key)
        ? {
            key: item.key,
            erased: null,
            kept: null,
            reason: item.reason === 'SETUP' ? 'SETUP' : null,
          }
        : { ...item, reason: item.reason === 'SHARED' ? null : item.reason },
    ),
    filesRemoved: null,
    filesKept: null,
  };
}
