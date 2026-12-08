import { describe, expect, it } from 'vitest';
import {
  DATA_RETENTION_OFF,
  dataRetentionSchema,
  RETENTION_APPLICATION_STATUSES,
  RETENTION_ENQUIRY_STATUSES,
} from '../data-retention.ts';
import { ADMISSION_APPLICATION_STATE_MACHINE } from '../state-machines/admission-application.ts';

const accepts = (months: unknown, days: unknown) =>
  dataRetentionSchema.safeParse({ closedEnquiryMonths: months, nonAdmittedApplicationDays: days })
    .success;

describe('data retention', () => {
  it('should be off by default', () => {
    expect(DATA_RETENTION_OFF).toEqual({
      closedEnquiryMonths: null,
      nonAdmittedApplicationDays: null,
    });
    expect(dataRetentionSchema.parse(DATA_RETENTION_OFF)).toEqual(DATA_RETENTION_OFF);
  });

  it.each([
    [6, 90],
    [120, 3650],
    [null, 90],
    [6, null],
  ])('should accept %s months and %s days', (months, days) => {
    expect(accepts(months, days)).toBe(true);
  });

  it.each([
    [5, null],
    [121, null],
    [null, 89],
    [null, 3651],
    [0, null],
    [-6, null],
    [6.5, null],
    ['12', null],
    [undefined, null],
    [null, undefined],
  ])('should refuse %s months and %s days', (months, days) => {
    expect(accepts(months, days)).toBe(false);
  });

  it('should refuse a key it does not know', () => {
    expect(
      dataRetentionSchema.safeParse({ ...DATA_RETENTION_OFF, attendanceYears: 5 }).success,
    ).toBe(false);
  });

  it('should name only statuses that ended without admission', () => {
    expect(RETENTION_ENQUIRY_STATUSES).toEqual(['LOST', 'DROPPED']);
    expect(RETENTION_APPLICATION_STATUSES).toEqual(['REJECTED', 'WITHDRAWN', 'EXPIRED']);
    for (const status of RETENTION_APPLICATION_STATUSES) {
      expect(ADMISSION_APPLICATION_STATE_MACHINE.canTransition(status, 'ENROLLED')).toBe(false);
    }
  });
});
