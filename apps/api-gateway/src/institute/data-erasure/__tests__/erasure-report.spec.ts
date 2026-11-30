import { ERASURE_ROW_KEYS } from '@roviq/common-types';
import { describe, expect, it } from 'vitest';
import { ERASERS } from '../erasers';
import { withOutcome, withUnticked } from '../erasure.repository';

const EMPTY = { items: [], filesRemoved: 0 };
const done = (erased: number, kept = 0) => ({
  erased,
  kept,
  reason: kept > 0 ? ('SHARED' as const) : null,
  fileIds: [],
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

  it('should have an eraser for every row, and none beside them', () => {
    expect(Object.keys(ERASERS).sort()).toEqual([...ERASURE_ROW_KEYS].sort());
    for (const key of ERASURE_ROW_KEYS) expect(ERASERS[key].length).toBeGreaterThan(0);
  });
});
