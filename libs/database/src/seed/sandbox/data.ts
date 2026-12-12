// The sandbox institute behind `pnpm sandbox:create` (#698): where the team tries features and
// real messages on the live system. Every name is plainly fictional, every address is on the
// reserved example.com domain, and the guardians' numbers are made up: the allow-list of the
// notification service keeps any message from reaching them.
import { type DefaultRole, DefaultRoles } from '@roviq/common-types';

export interface SandboxInstituteKey {
  slug: string;
  code: string;
  /** Starts every username of the sandbox's accounts: `<prefix>-class-teacher`. */
  usernamePrefix: string;
}

/** The sandbox on the live system; a spec runs with its own key. */
export const SANDBOX_INSTITUTE: SandboxInstituteKey = {
  slug: 'sandbox-institute-test-only',
  code: 'SANDBOX-TEST',
  usernamePrefix: 'sandbox',
};

export const SANDBOX_NAME = { en: 'Sandbox Institute', hi: 'सैंडबॉक्स इंस्टीट्यूट' };

export const SANDBOX_EMAIL_DOMAIN = 'example.com';

export const SANDBOX_STUDENTS_PER_SECTION = 10;

/** Admission numbers in the series the runtime would issue for these classes. */
export const SANDBOX_ADMISSION_NUMBER_CONFIG = {
  format: 'SBX/{value:04d}',
  year_format: 'YYYY',
  prefixes: {},
  no_prefix_from_class: 1,
} as const;

/** Every default institute role, once (`Teacher` is an old name of `ClassTeacher`). */
export const SANDBOX_ROLES: readonly DefaultRole[] = [...new Set(Object.values(DefaultRoles))];

/** The roles held by staff accounts; a student and a guardian sign in as people of a family. */
export const SANDBOX_STAFF_ROLES = SANDBOX_ROLES.filter(
  (role) => role !== DefaultRoles.Student && role !== DefaultRoles.Parent,
);

/** `sandbox-class-teacher`: the account that holds the role. */
export function sandboxUsername(prefix: string, role: DefaultRole): string {
  return `${prefix}-${role.replaceAll('_', '-')}`;
}

/** "Class Teacher" from `class_teacher`. */
export function roleTitle(role: DefaultRole): string {
  return role
    .split('_')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

/** "Sandbox Class Teacher": a name nobody holds, which also says what the account is for. */
export function sandboxStaffName(role: DefaultRole) {
  const title = roleTitle(role);
  return {
    firstName: { en: 'Sandbox', hi: 'सैंडबॉक्स' },
    lastName: { en: title, hi: title },
  };
}

/** "Sandbox Student 6A-01" and the guardian "Sandbox Guardian 6A-01". */
export function sandboxFamilyName(kind: 'Student' | 'Guardian', seat: string) {
  return {
    firstName: { en: 'Sandbox', hi: 'सैंडबॉक्स' },
    lastName: { en: `${kind} ${seat}`, hi: `${kind} ${seat}` },
  };
}

/**
 * A made-up Indian mobile number for the n-th guardian (1-based). It may belong to a real
 * person: only the allow-list (`SANDBOX_ALLOWED_PHONES`) lets a message through.
 */
export function sandboxGuardianPhone(n: number): { countryCode: string; number: string } {
  return { countryCode: '+91', number: `90000${String(n).padStart(5, '0')}` };
}
