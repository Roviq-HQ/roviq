// Canonical seed literals shared by seed implementations and e2e fixtures.
// Keep this file free of @roviq/* imports so test projects can resolve it directly.
import { SYSTEM_RESELLER_NAME, SYSTEM_RESELLER_SLUG } from '../constants.ts';
import type { AdmissionNumberConfig } from '../schema/tenant/institute-configs.ts';
import {
  admissionSeriesName,
  formatSequenceValue,
  resolveAdmissionPrefix,
  resolveAdmissionYear,
} from '../sequences/admission-number.ts';
import credentials from './credentials.json' with { type: 'json' };

// JSON, because the web app's dev-only sign-in list reads it too and cannot bundle this CommonJS library.
export const SEED_CREDENTIALS = credentials;

export const SEED_NAMES = {
  RESELLER_DIRECT: SYSTEM_RESELLER_NAME,
  RESELLER_2: 'Sunrise Education Partners',
  INSTITUTE_1: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
  INSTITUTE_2: { en: 'Rajasthan Public School', hi: 'राजस्थान पब्लिक स्कूल' },
  INSTITUTE_3: { en: 'Gyan Jyoti Vidyalaya', hi: 'ज्ञान ज्योति विद्यालय' },
} as const;

export const SEED_SLUGS = {
  RESELLER_DIRECT: SYSTEM_RESELLER_SLUG,
  INSTITUTE_1: 'saraswati-vidya-mandir',
  INSTITUTE_2: 'rajasthan-public-school',
  INSTITUTE_3: 'gyan-jyoti-vidyalaya',
  RESELLER_2: 'sunrise-education-partners',
} as const;

/**
 * Numbers a sign-in code opens. TEACHER is on the teacher only; FAMILY is on the guardian and
 * the student, so it shows the "who is signing in" step.
 */
export const SEED_PHONES = {
  TEACHER: { countryCode: '+91', number: '9876500002' },
  FAMILY: { countryCode: '+91', number: '9876500003' },
} as const;

/** The value of SIGN_IN_TEST_CODE on the development and e2e stacks. */
export const SEED_SIGN_IN_CODE = '482913';

/** Primary phone of the seeded institute admin: where impersonation approval codes go. */
export const SEED_ADMIN_PHONE = { countryCode: '+91', number: '9876500001' } as const;

export const SEED_PERSON_NAMES = {
  PRINCIPAL: {
    firstName: { en: 'Sudha', hi: 'सुधा' },
    lastName: { en: 'Iyer', hi: 'अय्यर' },
  },
  SUBJECT_TEACHER: {
    firstName: { en: 'Anjali', hi: 'अंजलि' },
    lastName: { en: 'Mehta', hi: 'मेहता' },
  },
  GUARDIAN_4: {
    firstName: { en: 'Kiran', hi: 'किरण' },
    lastName: { en: 'Kapoor', hi: 'कपूर' },
  },
  STUDENT_6: {
    firstName: { en: 'Ishaan', hi: 'ईशान' },
    lastName: { en: 'Kapoor', hi: 'कपूर' },
  },
  STUDENT_7: {
    firstName: { en: 'Meher', hi: 'मेहर' },
    lastName: { en: 'Kapoor', hi: 'कपूर' },
  },
} as const;

export const SEED_ADMISSION_NUMBER_CONFIG = {
  INST1: {
    format: '{prefix}{year}/{value:04d}',
    year_format: 'YYYY',
    prefixes: { '-3': 'N-', '-2': 'L-', '-1': 'U-', '1': 'A-' },
    no_prefix_from_class: 2,
  },
  INST2: {
    format: 'RPS/{year}/{value:04d}',
    year_format: 'YY-YY',
    prefixes: {},
    no_prefix_from_class: 1,
  },
} as const satisfies Record<string, AdmissionNumberConfig>;

/** A seeded admission, numbered the way the runtime would have numbered it on that date. */
export interface SeedAdmission {
  numericOrder: number;
  value: number;
  /** `YYYY-MM-DD`, stored as `student_profiles.admission_date`. */
  admissionDate: string;
  prefix: string;
  series: string;
  admissionNumber: string;
}

function seedAdmission(
  config: AdmissionNumberConfig,
  numericOrder: number,
  value: number,
  admissionDate: string,
): SeedAdmission {
  const [y, m, d] = admissionDate.split('-').map(Number);
  // Built from parts: `new Date('YYYY-MM-DD')` is UTC midnight and can fall in March locally.
  const year = resolveAdmissionYear(config, new Date(y, m - 1, d));
  const prefix = resolveAdmissionPrefix(config, numericOrder);
  return {
    numericOrder,
    value,
    admissionDate,
    prefix,
    series: admissionSeriesName(prefix),
    admissionNumber: formatSequenceValue(config.format, { prefix, year, value: BigInt(value) }),
  };
}

const NURSERY = -3;
const CLASS_5 = 5;

/** Institute 1's seeded students: three in Nursery (demo seed), four in Class 5 (e2e seed). */
export const SEED_ADMISSIONS = {
  STUDENT_1: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, NURSERY, 1, '2026-04-01'),
  STUDENT_6: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, NURSERY, 2, '2026-04-01'),
  STUDENT_7: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, NURSERY, 3, '2026-04-01'),
  STUDENT_2: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, CLASS_5, 1, '2025-04-01'),
  STUDENT_3: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, CLASS_5, 2, '2025-04-01'),
  STUDENT_4: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, CLASS_5, 3, '2025-04-01'),
  STUDENT_5: seedAdmission(SEED_ADMISSION_NUMBER_CONFIG.INST1, CLASS_5, 4, '2025-04-01'),
} as const;
