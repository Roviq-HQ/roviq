import { describe, expect, it } from 'vitest';
import { DATA_ERASURE_STATUS_VALUES } from '../enums/data-erasure.ts';
import { DATA_ERASURE_STATE_MACHINE } from './data-erasure.ts';

const ALLOWED = [
  'PENDING>APPROVED',
  'PENDING>REJECTED',
  'PENDING>WITHDRAWN',
  'APPROVED>IN_PROGRESS',
  'IN_PROGRESS>COMPLETED',
  'IN_PROGRESS>FAILED',
  'FAILED>IN_PROGRESS',
];

describe('DATA_ERASURE_STATE_MACHINE', () => {
  it('should allow exactly the forward moves, and a failed run to go again', () => {
    const allowed = DATA_ERASURE_STATUS_VALUES.flatMap((from) =>
      DATA_ERASURE_STATUS_VALUES.filter((to) =>
        DATA_ERASURE_STATE_MACHINE.canTransition(from, to),
      ).map((to) => `${from}>${to}`),
    );
    expect(allowed.sort()).toEqual([...ALLOWED].sort());
  });
});
