import { describe, expect, it } from 'vitest';
import {
  FEATURE_KEYS,
  type FeatureGrantInput,
  isFeatureKey,
  NO_FEATURE_GRANTS,
  resolveFeatures,
} from '../features.ts';

const NOW = new Date('2026-12-09T10:00:00.000Z');
const BEFORE_NOW = '2026-12-09T09:59:59.000Z';
const AFTER_NOW = '2026-12-10T00:00:00.000Z';
const KEY = 'examination.report_cards';

const grants = (input: Partial<FeatureGrantInput>): FeatureGrantInput => ({
  ...NO_FEATURE_GRANTS,
  ...input,
});

describe('isFeatureKey', () => {
  it('should accept a catalogue key', () => {
    expect(isFeatureKey(KEY)).toBe(true);
  });

  it('should refuse a key the catalogue does not have', () => {
    expect(isFeatureKey('bulk_sms')).toBe(false);
  });
});

describe('resolveFeatures', () => {
  it('should give no key without any grant', () => {
    expect(resolveFeatures(NO_FEATURE_GRANTS, NOW)).toEqual([]);
  });

  it("should give the plan's keys", () => {
    expect(resolveFeatures(grants({ plan: [KEY] }), NOW)).toEqual([KEY]);
  });

  it("should give an add-on's keys without the plan having them", () => {
    expect(resolveFeatures(grants({ addons: [KEY] }), NOW)).toEqual([KEY]);
  });

  it('should give a key a live granting override names', () => {
    const overrides = [{ key: KEY, mode: 'GRANT' as const, expiresAt: AFTER_NOW }];

    expect(resolveFeatures(grants({ overrides }), NOW)).toEqual([KEY]);
  });

  it('should take away a plan key a live revoking override names', () => {
    const overrides = [{ key: KEY, mode: 'REVOKE' as const, expiresAt: null }];

    expect(resolveFeatures(grants({ plan: [KEY], overrides }), NOW)).toEqual([]);
  });

  it('should let a revoking override win over a granting one for the same key', () => {
    const overrides = [
      { key: KEY, mode: 'GRANT' as const, expiresAt: null },
      { key: KEY, mode: 'REVOKE' as const, expiresAt: null },
    ];

    expect(resolveFeatures(grants({ overrides }), NOW)).toEqual([]);
  });

  it('should ignore an expired granting override', () => {
    const overrides = [{ key: KEY, mode: 'GRANT' as const, expiresAt: BEFORE_NOW }];

    expect(resolveFeatures(grants({ overrides }), NOW)).toEqual([]);
  });

  it('should ignore an expired revoking override', () => {
    const overrides = [{ key: KEY, mode: 'REVOKE' as const, expiresAt: BEFORE_NOW }];

    expect(resolveFeatures(grants({ plan: [KEY], overrides }), NOW)).toEqual([KEY]);
  });

  it('should treat an override that expires exactly now as expired', () => {
    const overrides = [{ key: KEY, mode: 'GRANT' as const, expiresAt: NOW.toISOString() }];

    expect(resolveFeatures(grants({ overrides }), NOW)).toEqual([]);
  });

  it('should drop a stored key the catalogue does not have', () => {
    expect(resolveFeatures(grants({ plan: ['advanced_timetable', KEY, 'bulk_sms'] }), NOW)).toEqual(
      [KEY],
    );
  });

  it('should keep a part whose feature is not itself a catalogue key', () => {
    // `examination` is not sold on its own, so its part needs no parent grant.
    expect(FEATURE_KEYS).not.toContain('examination');
    expect(resolveFeatures(grants({ plan: [KEY] }), NOW)).toEqual([KEY]);
  });

  it('should give each key once when several sources grant it', () => {
    const overrides = [{ key: KEY, mode: 'GRANT' as const, expiresAt: null }];

    expect(resolveFeatures(grants({ plan: [KEY, KEY], addons: [KEY], overrides }), NOW)).toEqual([
      KEY,
    ]);
  });
});
