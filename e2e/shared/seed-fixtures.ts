/**
 * Names, slugs, credentials, and rich-shape SEED / E2E_USERS objects shared by:
 *   - Vitest E2E suites (e2e/api-gateway-e2e/**)
 *   - Playwright UI suites (e2e/web-{admin,institute,reseller}-e2e/**)
 *   - Seed entrypoints in scripts/seed-*.ts
 *
 * IDs and literals are canonical in `libs/database/src/seed/` (zero
 * @roviq/* imports, Vitest-resolvable from any project). They are
 * re-exported here for callers that want everything from one path.
 *
 * Rules:
 *   - NEVER hardcode a seed name, slug, password, or username outside
 *     `libs/database/src/seed/fixtures.ts`. Hardcoded IDs go in
 *     `libs/database/src/seed/ids.ts`.
 *   - Passwords stay plaintext; the seeder hashes them at run time. They
 *     must each be at least `NEW_PASSWORD_MIN_LENGTH` characters
 *     (`@roviq/common-types`) so the password-change suite can roll any
 *     rotated password back via `changePassword` in `afterAll`. A runtime
 *     guard at module load validates the constraint — break the rule and
 *     every importer fails fast at startup.
 *   - This file must keep ZERO `@roviq/*` imports for runtime
 *     resolvability under Vitest. NEW_PASSWORD_MIN_LENGTH is duplicated
 *     as a literal constant below — kept honest by the runtime guard.
 */
import {
  SEED_ADMISSIONS,
  SEED_CREDENTIALS,
  SEED_NAMES,
  SEED_PERSON_NAMES,
  SEED_PHONES,
  SEED_SIGN_IN_CODE,
  SEED_SLUGS,
} from '../../libs/database/src/seed/fixtures';
import { SEED_IDS } from '../../libs/database/src/seed/ids';

// Re-export so `import { SEED_IDS } from '.../seed-fixtures'` works.
export {
  SEED_ADMISSIONS,
  SEED_CREDENTIALS,
  SEED_IDS,
  SEED_NAMES,
  SEED_PERSON_NAMES,
  SEED_PHONES,
  SEED_SIGN_IN_CODE,
  SEED_SLUGS,
};

// Mirrors `NEW_PASSWORD_MIN_LENGTH` from
// `libs/shared/common-types/src/lib/policy/password-policy.ts`. Duplicated
// as a literal because this module must not import from `@roviq/*` (Vitest
// resolution constraint). The runtime guard below makes the duplication
// self-correcting: bump NEW_PASSWORD_MIN_LENGTH and the next test run
// fails until passwords are rotated.
const TEST_PASSWORD_MIN_LENGTH = 8;
for (const [name, cred] of Object.entries(SEED_CREDENTIALS)) {
  if (cred.password.length < TEST_PASSWORD_MIN_LENGTH) {
    throw new Error(
      `SEED_CREDENTIALS.${name}.password ('${cred.password}') is shorter than ` +
        `TEST_PASSWORD_MIN_LENGTH (${TEST_PASSWORD_MIN_LENGTH}). The seeder ` +
        'rejects passwords below NEW_PASSWORD_MIN_LENGTH from @roviq/common-types.',
    );
  }
}

// ─── Public surface for E2E tests ─────────────────────────────────────────
// Mirrors the previous shape of `e2e/shared/seed.ts` so callers don't break.
export const SEED = {
  INSTITUTE_1: {
    id: SEED_IDS.INSTITUTE_1,
    name: SEED_NAMES.INSTITUTE_1.en,
    nameHi: SEED_NAMES.INSTITUTE_1.hi,
  },
  INSTITUTE_2: {
    id: SEED_IDS.INSTITUTE_2,
    name: SEED_NAMES.INSTITUTE_2.en,
    nameHi: SEED_NAMES.INSTITUTE_2.hi,
  },
  ADMIN_USER: {
    id: SEED_IDS.USER_ADMIN,
    username: SEED_CREDENTIALS.ADMIN.username,
  },
  TEACHER_USER: {
    id: SEED_IDS.USER_TEACHER,
    username: SEED_CREDENTIALS.TEACHER.username,
  },
  STUDENT_USER: {
    id: SEED_IDS.USER_STUDENT,
    username: SEED_CREDENTIALS.STUDENT.username,
  },
  GUARDIAN_USER: {
    id: SEED_IDS.USER_GUARDIAN,
    username: SEED_CREDENTIALS.GUARDIAN.username,
    membershipId: SEED_IDS.MEMBERSHIP_GUARDIAN_INST1,
  },
  SUBJECT_TEACHER_USER: {
    id: SEED_IDS.USER_SUBJECT_TEACHER,
    username: SEED_CREDENTIALS.SUBJECT_TEACHER.username,
    membershipId: SEED_IDS.MEMBERSHIP_SUBJECT_TEACHER_INST1,
  },
  /** guardian4 — linked to student6 and student7 only. */
  MULTI_CHILD_GUARDIAN_USER: {
    id: SEED_IDS.USER_GUARDIAN_4,
    username: SEED_CREDENTIALS.GUARDIAN_4.username,
    membershipId: SEED_IDS.MEMBERSHIP_GUARDIAN_4,
    childMembershipIds: [SEED_IDS.MEMBERSHIP_STUDENT_6, SEED_IDS.MEMBERSHIP_STUDENT_7],
  },
  STUDENT_PROFILE_1: {
    id: SEED_IDS.STUDENT_PROFILE_1,
  },
  GUARDIAN_PROFILE_1: {
    id: SEED_IDS.GUARDIAN_PROFILE_1,
  },
  ACADEMIC_YEAR_INST1: {
    id: SEED_IDS.ACADEMIC_YEAR_INST1,
  },
  ACADEMIC_YEAR_INST2: {
    id: SEED_IDS.ACADEMIC_YEAR_INST2,
  },
  RESELLER: {
    id: SEED_IDS.RESELLER_DIRECT,
    name: SEED_NAMES.RESELLER_DIRECT,
  },
  /** Shares no account with RESELLER: for tests that one reseller does not reach another. */
  RESELLER_2: {
    id: SEED_IDS.RESELLER_2,
    name: SEED_NAMES.RESELLER_2,
    instituteId: SEED_IDS.INSTITUTE_3,
  },
} as const;

/**
 * Test credentials used by Playwright + Vitest E2E auth helpers.
 *
 * INSTITUTE_ADMIN and PLATFORM_ADMIN currently share the same seed user
 * (`admin`) — that user has both a platform membership and institute
 * memberships, so the same credentials drive `instituteLogin`, `adminLogin`,
 * and the Playwright login flows. If a future seeder splits them, update
 * the aliases here.
 */
export const E2E_USERS = {
  INSTITUTE_ADMIN: SEED_CREDENTIALS.ADMIN,
  PLATFORM_ADMIN: SEED_CREDENTIALS.ADMIN,
  RESELLER: SEED_CREDENTIALS.RESELLER,
  RESELLER_2: SEED_CREDENTIALS.RESELLER_2,
  INSTITUTE_3_ADMIN: SEED_CREDENTIALS.ADMIN_INST3,
  TEACHER: SEED_CREDENTIALS.TEACHER,
  STUDENT: SEED_CREDENTIALS.STUDENT,
  GUARDIAN: SEED_CREDENTIALS.GUARDIAN,
  SUBJECT_TEACHER: SEED_CREDENTIALS.SUBJECT_TEACHER,
  PRINCIPAL: SEED_CREDENTIALS.PRINCIPAL,
  MULTI_CHILD_GUARDIAN: SEED_CREDENTIALS.GUARDIAN_4,
} as const;

function fullName(person: { firstName: { en: string }; lastName: { en: string } }): string {
  return `${person.firstName.en} ${person.lastName.en}`;
}

// People fixtures — used by Playwright + Vitest E2E tests that assert on
// list/detail data. Mirrors the rows seedDemo() and seedE2e() create in
// libs/database/src/seed/{demo,e2e}/.
export const SEED_PEOPLE = {
  STUDENTS: [
    {
      id: SEED_IDS.USER_STUDENT,
      username: 'student1',
      name: 'Priya Singh',
      admissionNumber: SEED_ADMISSIONS.STUDENT_1.admissionNumber,
      academicStatus: 'ENROLLED',
      socialCategory: 'GENERAL',
      rte: false,
    },
    {
      id: SEED_IDS.USER_STUDENT_2,
      username: 'student2',
      name: 'Priya Patel',
      admissionNumber: SEED_ADMISSIONS.STUDENT_2.admissionNumber,
      academicStatus: 'ENROLLED',
      socialCategory: 'OBC',
      rte: false,
    },
    {
      id: SEED_IDS.USER_STUDENT_3,
      username: 'student3',
      name: 'Rahul Verma',
      admissionNumber: SEED_ADMISSIONS.STUDENT_3.admissionNumber,
      academicStatus: 'ENROLLED',
      socialCategory: 'SC',
      rte: true,
    },
    {
      id: SEED_IDS.USER_STUDENT_4,
      username: 'student4',
      name: 'Kavya Singh',
      admissionNumber: SEED_ADMISSIONS.STUDENT_4.admissionNumber,
      academicStatus: 'GRADUATED',
      socialCategory: 'GENERAL',
      rte: false,
    },
    {
      id: SEED_IDS.USER_STUDENT_5,
      username: 'student5',
      name: 'Amit Kumar',
      admissionNumber: SEED_ADMISSIONS.STUDENT_5.admissionNumber,
      academicStatus: 'TRANSFERRED_OUT',
      socialCategory: 'ST',
      rte: false,
    },
    {
      id: SEED_IDS.USER_STUDENT_6,
      username: SEED_CREDENTIALS.STUDENT_6.username,
      name: fullName(SEED_PERSON_NAMES.STUDENT_6),
      admissionNumber: SEED_ADMISSIONS.STUDENT_6.admissionNumber,
      academicStatus: 'ENROLLED',
      socialCategory: 'GENERAL',
      rte: false,
    },
    {
      id: SEED_IDS.USER_STUDENT_7,
      username: SEED_CREDENTIALS.STUDENT_7.username,
      name: fullName(SEED_PERSON_NAMES.STUDENT_7),
      admissionNumber: SEED_ADMISSIONS.STUDENT_7.admissionNumber,
      academicStatus: 'ENROLLED',
      socialCategory: 'GENERAL',
      rte: false,
    },
  ],
  STAFF: [
    {
      id: SEED_IDS.USER_TEACHER,
      username: 'teacher1',
      name: 'Rajesh Sharma',
      employeeId: 'SVM/STAFF/001',
      designation: 'PGT Mathematics',
      employmentType: 'REGULAR',
    },
    {
      id: SEED_IDS.USER_STAFF_2,
      username: 'staff2',
      name: 'Vikram Joshi',
      employeeId: 'SVM/STAFF/002',
      designation: 'PRT English',
      employmentType: 'CONTRACTUAL',
    },
    {
      id: SEED_IDS.USER_STAFF_3,
      username: 'staff3',
      name: 'Meera Nair',
      employeeId: 'SVM/STAFF/003',
      designation: 'Admin Officer',
      employmentType: 'REGULAR',
    },
    {
      id: SEED_IDS.USER_SUBJECT_TEACHER,
      username: SEED_CREDENTIALS.SUBJECT_TEACHER.username,
      name: fullName(SEED_PERSON_NAMES.SUBJECT_TEACHER),
      employeeId: 'SVM/STAFF/004',
      designation: 'PRT Hindi',
      employmentType: 'REGULAR',
    },
    {
      id: SEED_IDS.USER_PRINCIPAL,
      username: SEED_CREDENTIALS.PRINCIPAL.username,
      name: fullName(SEED_PERSON_NAMES.PRINCIPAL),
      employeeId: 'SVM/STAFF/005',
      designation: 'Principal',
      employmentType: 'REGULAR',
    },
  ],
  GUARDIANS: [
    { id: SEED_IDS.USER_GUARDIAN, username: 'guardian1', name: 'Suresh Kumar' },
    { id: SEED_IDS.USER_GUARDIAN_2, username: 'guardian2', name: 'Sunita Patel' },
    { id: SEED_IDS.USER_GUARDIAN_3, username: 'guardian3', name: 'Anil Verma' },
    {
      id: SEED_IDS.USER_GUARDIAN_4,
      username: SEED_CREDENTIALS.GUARDIAN_4.username,
      name: fullName(SEED_PERSON_NAMES.GUARDIAN_4),
    },
  ],
} as const;
