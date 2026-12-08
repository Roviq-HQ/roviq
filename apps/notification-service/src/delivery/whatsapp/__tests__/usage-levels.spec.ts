import { describe, expect, it } from 'vitest';
import { reachedLevels, usageDay } from '../usage-levels.ts';

describe('reachedLevels', () => {
  it.each([
    [4, 10, []],
    [5, 10, [50]],
    [85, 100, [50, 60, 70, 80]],
    [10, 10, [50, 60, 70, 80, 90, 100]],
    [15, 10, [50, 60, 70, 80, 90, 100]],
    // Rounds down: 1 of 3 is 33%, 2 of 3 is 66%.
    [2, 3, [50, 60]],
    [0, 1, []],
    [1, 1, [50, 60, 70, 80, 90, 100]],
  ])('%i of %i', (sent, cap, levels) => {
    expect(reachedLevels(sent, cap)).toEqual(levels);
  });
});

describe('usageDay', () => {
  it('changes at midnight in India', () => {
    expect(usageDay(new Date('2026-12-01T18:29:59.000Z'))).toBe('2026-12-01');
    expect(usageDay(new Date('2026-12-01T18:30:00.000Z'))).toBe('2026-12-02');
  });
});
