import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { isValidPlanFeatures } from '../dto/plan-features.validator.ts';
import { UpdatePlanInput } from '../dto/update-plan.input.ts';

const KEY = 'examination.report_cards';
const LIMITS = { maxStudents: 10, maxStaff: 5, maxStorageMb: 512, auditLogRetentionDays: 90 };

describe('isValidPlanFeatures', () => {
  it('should accept no keys', () => {
    expect(isValidPlanFeatures([])).toBe(true);
  });

  it('should accept catalogue keys', () => {
    expect(isValidPlanFeatures([KEY])).toBe(true);
  });

  it('should refuse a key the catalogue does not have', () => {
    expect(isValidPlanFeatures([KEY, 'bulk_sms'])).toBe(false);
  });

  it('should refuse a repeated key', () => {
    expect(isValidPlanFeatures([KEY, KEY])).toBe(false);
  });

  it('should refuse a value that is not a list of text', () => {
    expect(isValidPlanFeatures(KEY)).toBe(false);
    expect(isValidPlanFeatures([42])).toBe(false);
    expect(isValidPlanFeatures(undefined)).toBe(false);
  });
});

describe('UpdatePlanInput entitlements', () => {
  const errorsFor = (entitlements: object | undefined) =>
    validate(Object.assign(new UpdatePlanInput(), { version: 1, entitlements }));

  it('should pass entitlements with catalogue keys', async () => {
    await expect(errorsFor({ ...LIMITS, features: [KEY] })).resolves.toEqual([]);
  });

  it('should pass an update that leaves entitlements out', async () => {
    await expect(errorsFor(undefined)).resolves.toEqual([]);
  });

  it('should refuse entitlements without a features list', async () => {
    const errors = await errorsFor(LIMITS);

    expect(errors.map((error) => error.constraints)).toEqual([
      {
        hasCatalogueFeatures: 'entitlements.features must list known paid feature keys, each once',
      },
    ]);
  });

  it('should refuse entitlements with an unknown key', async () => {
    const errors = await errorsFor({ ...LIMITS, features: ['advanced_timetable'] });

    expect(errors.map((error) => error.property)).toEqual(['entitlements']);
  });
});
