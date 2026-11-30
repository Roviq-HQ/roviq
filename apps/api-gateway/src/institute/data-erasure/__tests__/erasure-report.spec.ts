import { ERASURE_ROW_KEYS, type ErasureReportItem, type ErasureRowKey } from '@roviq/common-types';
import { describe, expect, it } from 'vitest';
import { ERASERS } from '../erasers';
import { withOutcome, withoutOtherRecords, withUnticked } from '../erasure-report';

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

  it('should name nothing as shared, and no number of files or of what depends on who asked', () => {
    const item = (
      key: ErasureRowKey,
      erased: number,
      kept: number,
      reason: ErasureReportItem['reason'],
    ): ErasureReportItem => ({ key, erased, kept, reason });
    expect(
      withoutOtherRecords({
        items: [
          item('ADDRESSES', 0, 2, 'SHARED'),
          item('PHOTO', 0, 0, 'SETUP'),
          item('OPTIONAL_IDENTITY_NUMBERS', 0, 1, 'SHARED'),
          item('MEDICAL_NOTES', 1, 0, null),
          item('GUARDIAN_DETAILS', 1, 1, 'OTHER_GUARDIAN'),
          item('LEAVE_REASONS', 2, 0, null),
        ],
        filesRemoved: 3,
        filesKept: 1,
      }),
    ).toEqual({
      items: [
        { key: 'ADDRESSES', erased: 0, kept: 2, reason: null },
        { key: 'PHOTO', erased: 0, kept: 0, reason: 'SETUP' },
        { key: 'OPTIONAL_IDENTITY_NUMBERS', erased: 0, kept: 1, reason: null },
        { key: 'MEDICAL_NOTES', erased: 1, kept: 0, reason: null },
        { key: 'GUARDIAN_DETAILS', erased: null, kept: null, reason: null },
        { key: 'LEAVE_REASONS', erased: 2, kept: 0, reason: null },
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
