import { describe, expect, it } from 'vitest';
import { BusinessException } from '../business-exception.ts';
import { GRIEVANCE_STATUS_VALUES, type GrievanceStatus } from '../enums/grievance.ts';
import { ErrorCode } from '../error-codes.ts';
import { GRIEVANCE_STATE_MACHINE } from './grievance.ts';

describe('GRIEVANCE_STATE_MACHINE', () => {
  it('should declare an entry for every GrievanceStatus value', () => {
    const keys = Object.keys(GRIEVANCE_STATE_MACHINE.transitions);
    expect(keys.sort()).toEqual([...GRIEVANCE_STATUS_VALUES].sort());
  });

  it.each([
    ['OPEN', 'IN_PROGRESS'],
    ['OPEN', 'RESOLVED'],
    ['IN_PROGRESS', 'RESOLVED'],
  ] as Array<[GrievanceStatus, GrievanceStatus]>)('should allow %s → %s', (from, to) => {
    expect(GRIEVANCE_STATE_MACHINE.canTransition(from, to)).toBe(true);
  });

  it.each([
    ['IN_PROGRESS', 'OPEN'],
    ['RESOLVED', 'OPEN'],
    ['RESOLVED', 'IN_PROGRESS'],
    ['OPEN', 'OPEN'],
    ['IN_PROGRESS', 'IN_PROGRESS'],
    ['RESOLVED', 'RESOLVED'],
  ] as Array<[GrievanceStatus, GrievanceStatus]>)('should refuse %s → %s', (from, to) => {
    expect(GRIEVANCE_STATE_MACHINE.canTransition(from, to)).toBe(false);
  });

  it('should throw INVALID_STATE_TRANSITION when a resolved grievance is reopened', () => {
    let caught: unknown;
    try {
      GRIEVANCE_STATE_MACHINE.assertTransition('RESOLVED', 'OPEN');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(BusinessException);
    expect((caught as BusinessException).code).toBe(ErrorCode.INVALID_STATE_TRANSITION);
  });
});
