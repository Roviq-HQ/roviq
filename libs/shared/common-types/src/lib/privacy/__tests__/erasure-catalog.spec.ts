import { describe, expect, it } from 'vitest';
import { ACADEMIC_STATUS_VALUES } from '../../enums/user-profile.ts';
import {
  ERASURE_ERASES_IDENTIFIER,
  ERASURE_KEPT_KEYS,
  ERASURE_KEPT_TABLES,
  ERASURE_ROW_KEYS,
  ERASURE_ROW_OF_DOCUMENT,
  ERASURE_ROW_TABLES,
  ERASURE_STATE_OF_STATUS,
  erasureItemsFor,
  erasurePolicySchema,
  erasureRowsSchema,
  RECOMMENDED_ERASURE_ROWS,
  readErasurePolicy,
} from '../erasure-catalog.ts';

const accepts = (rows: unknown) => erasureRowsSchema.safeParse(rows).success;
const POLICY = {
  version: 1,
  rows: RECOMMENDED_ERASURE_ROWS,
  savedAt: '2026-11-30T00:00:00.000Z',
  savedByMembershipId: '00000000-0000-7000-8000-000000000001',
};

describe('erasure catalog', () => {
  it('should recommend five rows always, six after leaving', () => {
    expect(erasureItemsFor(RECOMMENDED_ERASURE_ROWS, 'ENROLLED')).toEqual([
      'PHOTO',
      'AADHAAR_CARD_SCAN',
      'OPTIONAL_IDENTITY_NUMBERS',
      'MEDICAL_NOTES',
      'BLOOD_GROUP_MOTHER_TONGUE',
    ]);
    expect(erasureItemsFor(RECOMMENDED_ERASURE_ROWS, 'LEFT')).toEqual([...ERASURE_ROW_KEYS]);
  });

  it('should accept the recommended rows and all unticked', () => {
    expect(accepts(RECOMMENDED_ERASURE_ROWS)).toBe(true);
    const none = Object.fromEntries(
      ERASURE_ROW_KEYS.map((key) => [key, { enrolled: false, left: false }]),
    );
    expect(accepts(none)).toBe(true);
  });

  it.each([
    ['a missing row', { ...RECOMMENDED_ERASURE_ROWS, PHOTO: undefined }],
    ['an unknown row', { ...RECOMMENDED_ERASURE_ROWS, CONSENT: { enrolled: true, left: true } }],
    [
      'erased while enrolled and kept after leaving',
      { ...RECOMMENDED_ERASURE_ROWS, PHOTO: { enrolled: true, left: false } },
    ],
    [
      'a value that is not a boolean',
      { ...RECOMMENDED_ERASURE_ROWS, PHOTO: { enrolled: 1, left: 1 } },
    ],
    [
      'an extra choice',
      { ...RECOMMENDED_ERASURE_ROWS, PHOTO: { enrolled: true, left: true, x: true } },
    ],
    ['no rows', null],
  ])('should refuse %s', (_label, rows) => {
    expect(accepts(rows)).toBe(false);
  });

  it('should accept a stored policy and nothing beside it', () => {
    expect(erasurePolicySchema.safeParse(POLICY).success).toBe(true);
    for (const bad of [
      { ...POLICY, version: 0 },
      { ...POLICY, savedByMembershipId: 'x' },
      { ...POLICY, extra: 1 },
      {},
      null,
    ]) {
      expect(erasurePolicySchema.safeParse(bad).success).toBe(false);
    }
  });

  it('should read a setup of another catalog: the version stays, a new row is unticked', () => {
    const { PHOTO: _photo, ...others } = RECOMMENDED_ERASURE_ROWS;
    const stored = {
      ...POLICY,
      version: 7,
      rows: { ...others, GONE_ROW: { enrolled: true, left: true }, ADDRESSES: 'broken' },
    };
    expect(readErasurePolicy(stored)).toEqual({
      ...POLICY,
      version: 7,
      rows: {
        ...RECOMMENDED_ERASURE_ROWS,
        PHOTO: { enrolled: false, left: false },
        ADDRESSES: { enrolled: false, left: false },
      },
    });
    expect(readErasurePolicy(POLICY)).toEqual(POLICY);
    for (const none of [null, undefined, {}, { ...POLICY, version: 0 }]) {
      expect(readErasurePolicy(none)).toBeNull();
    }
  });

  it('should count a student as enrolled or left for every status', () => {
    const left = ACADEMIC_STATUS_VALUES.filter((s) => ERASURE_STATE_OF_STATUS[s] === 'LEFT');
    expect(left.sort()).toEqual(
      ['DROPPED_OUT', 'EXPELLED', 'GRADUATED', 'PASSOUT', 'TRANSFERRED_OUT', 'WITHDRAWN'].sort(),
    );
  });

  it('should keep the evidence documents and the board and education numbers', () => {
    const keptDocuments = Object.entries(ERASURE_ROW_OF_DOCUMENT)
      .filter(([, row]) => row === null)
      .map(([type]) => type);
    expect(keptDocuments).toEqual(['BIRTH_CERTIFICATE', 'TC_INCOMING']);
    const keptNumbers = Object.entries(ERASURE_ERASES_IDENTIFIER)
      .filter(([, erased]) => !erased)
      .map(([type]) => type);
    expect(keptNumbers.sort()).toEqual(
      [
        'APAAR',
        'BSEH_ENROLLMENT',
        'CBSE_REGISTRATION',
        'MIGRATION_CERTIFICATE',
        'PEN',
        'SHALA_DARPAN_ID',
      ].sort(),
    );
  });

  it('should name tables for every row, and no log or account among what is erased', () => {
    for (const key of ERASURE_ROW_KEYS) expect(ERASURE_ROW_TABLES[key].length).toBeGreaterThan(0);
    for (const key of ERASURE_KEPT_KEYS) expect(ERASURE_KEPT_TABLES[key].length).toBeGreaterThan(0);
    const never = [
      ...ERASURE_KEPT_TABLES.LOGS,
      ...ERASURE_KEPT_TABLES.SIGN_IN_ACCOUNT,
      ...ERASURE_KEPT_TABLES.CONSENT_HISTORY,
      ...ERASURE_KEPT_TABLES.ACADEMIC_RECORD,
      ...ERASURE_KEPT_TABLES.ISSUED_CERTIFICATES,
    ];
    expect(ERASURE_ROW_KEYS.flatMap((key) => ERASURE_ROW_TABLES[key])).not.toEqual(
      expect.arrayContaining([expect.stringMatching(new RegExp(`^(${never.join('|')})$`))]),
    );
  });
});
