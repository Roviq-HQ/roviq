import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type ErasureRowKey,
} from '@roviq/common-types';
import { type ErasureTally, UNCOUNTED_ROWS } from './erasers';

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

/** A row as a reader may see it; null where the number is not for them. */
export interface ErasureItemView extends Omit<ErasureReportItem, 'erased' | 'kept'> {
  erased: number | null;
  kept: number | null;
}

/** A report as a reader may see it. */
export interface ErasureReportView {
  items: ErasureItemView[];
  filesRemoved: number | null;
  filesKept: number | null;
}

/** A row that depends on who asked keeps neither its numbers nor its reason. */
export function withoutWhoAsked(item: ErasureItemView): ErasureItemView {
  if (!UNCOUNTED_ROWS.has(item.key)) return item;
  const reason = item.reason === 'SETUP' ? item.reason : null;
  return { key: item.key, erased: null, kept: null, reason };
}

/** The numbers without the word that the person has another record here. */
export function withoutShared(item: ErasureItemView): ErasureItemView {
  return { ...item, reason: item.reason === 'SHARED' ? null : item.reason };
}

/** The report without who asked, nothing named as shared, and no number of files. */
export function withoutOtherRecords(report: ErasureReport): ErasureReportView {
  return {
    items: report.items.map((item) => withoutShared(withoutWhoAsked(item))),
    filesRemoved: null,
    filesKept: null,
  };
}
