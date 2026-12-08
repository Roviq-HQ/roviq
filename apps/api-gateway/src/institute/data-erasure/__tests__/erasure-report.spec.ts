import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type ErasureRowKey,
} from '@roviq/common-types';
import { describe, expect, it } from 'vitest';
import { ERASERS } from '../erasers.ts';
import { withOutcome, withoutNumbers, withUnticked } from '../erasure-report.ts';

const EMPTY = { items: [], filesRemoved: 0, filesKept: 0 };
const done = (erased: number, kept = 0) => ({
  erased,
  kept,
  reason: kept > 0 ? ('SHARED' as const) : null,
});

describe('erasure report', () => {
  it('should add up what the steps of a row erased and kept', () => {
    const one = withOutcome(EMPTY, 'PHOTO', done(1), true);
    const two = withOutcome(one, 'PHOTO', done(2, 3), false);
    expect(two.items).toEqual([{ key: 'PHOTO', erased: 3, kept: 3, reason: 'SHARED' }]);
  });

  it('should count on a retry only what it erases, and what it still keeps', () => {
    const before = withOutcome(EMPTY, 'PHOTO', done(1, 2), true);
    const after = withOutcome(before, 'PHOTO', done(0, 2), true);
    expect(after.items).toEqual([{ key: 'PHOTO', erased: 1, kept: 2, reason: 'SHARED' }]);
    const gone = withOutcome(after, 'PHOTO', done(2), true);
    expect(gone.items).toEqual([{ key: 'PHOTO', erased: 3, kept: 0, reason: null }]);
  });

  it('should name every row of the catalog at the end', () => {
    const report = withUnticked(withOutcome(EMPTY, 'ADDRESSES', done(1), true), [
      'ADDRESSES',
      'PHOTO',
    ]);
    expect(report.items.map((item) => item.key)).toEqual([...ERASURE_ROW_KEYS]);
    expect(report.items.find((item) => item.key === 'PHOTO')?.reason).toBeNull();
    expect(report.items.find((item) => item.key === 'MEDICAL_NOTES')?.reason).toBe('SETUP');
  });

  it('should give whoever may not decide no number, and no reason but the setup', () => {
    const item = (
      key: ErasureRowKey,
      erased: number,
      kept: number,
      reason: ErasureReportItem['reason'],
    ): ErasureReportItem => ({ key, erased, kept, reason });
    const report: ErasureReport = {
      items: [
        item('ADDRESSES', 0, 2, 'SHARED'),
        item('PHOTO', 0, 3, 'SETUP'),
        item('MEDICAL_NOTES', 1, 0, null),
        item('GUARDIAN_DETAILS', 0, 1, 'OTHER_CHILD'),
        item('LEAVE_REASONS', 0, 1, 'OTHER_GUARDIAN'),
      ],
      filesRemoved: 3,
      filesKept: 1,
    };
    expect(withoutNumbers(report)).toEqual({
      items: [
        { key: 'ADDRESSES', erased: null, kept: null, reason: null },
        { key: 'PHOTO', erased: null, kept: null, reason: 'SETUP' },
        { key: 'MEDICAL_NOTES', erased: null, kept: null, reason: null },
        { key: 'GUARDIAN_DETAILS', erased: null, kept: null, reason: null },
        { key: 'LEAVE_REASONS', erased: null, kept: null, reason: null },
      ],
      filesRemoved: null,
      filesKept: null,
    });
  });

  it('should have an eraser for every row, and none beside them', () => {
    expect(Object.keys(ERASERS).sort()).toEqual([...ERASURE_ROW_KEYS].sort());
    for (const key of ERASURE_ROW_KEYS) expect(ERASERS[key].length).toBeGreaterThan(0);
  });
});
