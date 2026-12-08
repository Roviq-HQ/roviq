// principal1: the principal of Institute 1. The role signs off leave and certificates,
// so the approval steps can be tried with someone other than the admin who asked.
import { type DefaultRole, DefaultRoles } from '@roviq/common-types';
import type { DrizzleDB } from '../../providers.ts';
import { SEED_CREDENTIALS, SEED_PERSON_NAMES } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedDemoStaffUser } from './staff-user.ts';

export async function seedDemoPrincipal(
  tx: DrizzleDB,
  inst1Id: string,
  roleIds: Partial<Record<DefaultRole, string>>,
): Promise<void> {
  const roleId = roleIds[DefaultRoles.Principal];
  if (!roleId) throw new Error(`Role "${DefaultRoles.Principal}" not found in seeded roles`);

  await seedDemoStaffUser(tx, inst1Id, {
    userId: SEED_IDS.USER_PRINCIPAL,
    membershipId: SEED_IDS.MEMBERSHIP_PRINCIPAL_INST1,
    staffProfileId: SEED_IDS.STAFF_PROFILE_PRINCIPAL,
    roleId,
    credentials: SEED_CREDENTIALS.PRINCIPAL,
    email: 'principal1@svm-ggn.edu.in',
    name: SEED_PERSON_NAMES.PRINCIPAL,
    gender: 'FEMALE',
    employeeId: 'SVM/STAFF/005',
    designation: 'Principal',
    dateOfJoining: '2019-04-01',
  });
}
