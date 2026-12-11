import { hash } from '@node-rs/argon2';
import { DEFAULT_ROLE_ABILITIES, DefaultRoles, ResellerTier } from '@roviq/common-types';
import { SYSTEM_USER_ID } from '../../constants.ts';
import type { DrizzleDB } from '../../providers.ts';
import { RESELLER_SYSTEM_ROLE_ABILITIES } from '../../reseller-system-roles.ts';
import {
  institutes,
  memberships,
  resellerMemberships,
  resellers,
  roles,
  userProfiles,
  users,
} from '../../schema/index.ts';
import { SEED_CREDENTIALS, SEED_NAMES, SEED_SLUGS } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const EMAIL_VERIFIED_AT = new Date('2026-01-01T00:00:00Z');

/**
 * A reseller with one institute, sharing no account with the built-in reseller or its institutes, so a
 * test can show that one reseller's data and events do not reach another. Its billing rows are
 * in the EE seed.
 */
export async function seedE2eSecondReseller(tx: DrizzleDB): Promise<void> {
  await tx
    .insert(resellers)
    .values({
      id: SEED_IDS.RESELLER_2,
      name: SEED_NAMES.RESELLER_2,
      slug: SEED_SLUGS.RESELLER_2,
      tier: ResellerTier.FULL_MANAGEMENT,
      ...BY,
    })
    .onConflictDoNothing();
  await tx
    .insert(institutes)
    .values({
      id: SEED_IDS.INSTITUTE_3,
      resellerId: SEED_IDS.RESELLER_2,
      name: SEED_NAMES.INSTITUTE_3,
      slug: SEED_SLUGS.INSTITUTE_3,
      code: 'GJV-KTA-01',
      type: 'SCHOOL',
      structureFramework: 'NEP',
      status: 'ACTIVE',
      setupStatus: 'COMPLETED',
      isDemo: false,
      departments: ['PRIMARY'],
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      // A gateway order needs both.
      contact: {
        phones: [
          {
            countryCode: '+91',
            number: '9829012345',
            isPrimary: true,
            isWhatsappEnabled: false,
            label: 'Office',
          },
        ],
        emails: [{ address: 'office@gjv-kota.edu.in', isPrimary: true, label: 'General' }],
      },
      supportedLocales: ['en', 'hi'],
      defaultLocale: 'en',
      ...BY,
    })
    .onConflictDoNothing();

  await tx
    .insert(roles)
    .values([
      {
        id: SEED_IDS.ROLE_RESELLER_2_FULL_ADMIN,
        scope: 'reseller',
        resellerId: SEED_IDS.RESELLER_2,
        name: { en: 'reseller_full_admin' },
        abilities: RESELLER_SYSTEM_ROLE_ABILITIES.reseller_full_admin,
        isSystem: true,
        isDefault: false,
        ...BY,
      },
      {
        id: SEED_IDS.ROLE_ADMIN_INST3,
        scope: 'institute',
        tenantId: SEED_IDS.INSTITUTE_3,
        name: { en: DefaultRoles.InstituteAdmin },
        abilities: [...DEFAULT_ROLE_ABILITIES[DefaultRoles.InstituteAdmin]],
        isDefault: true,
        ...BY,
      },
    ])
    .onConflictDoNothing();

  await tx
    .insert(users)
    .values([
      {
        id: SEED_IDS.USER_RESELLER_2,
        username: SEED_CREDENTIALS.RESELLER_2.username,
        email: 'reseller2@sunrise.test',
        passwordHash: await hash(SEED_CREDENTIALS.RESELLER_2.password),
        emailVerifiedAt: EMAIL_VERIFIED_AT,
        ...BY,
      },
      {
        id: SEED_IDS.USER_ADMIN_INST3,
        username: SEED_CREDENTIALS.ADMIN_INST3.username,
        email: 'admin3@gjv-kota.edu.in',
        passwordHash: await hash(SEED_CREDENTIALS.ADMIN_INST3.password),
        emailVerifiedAt: EMAIL_VERIFIED_AT,
        ...BY,
      },
    ])
    .onConflictDoNothing();
  const resellerName = { firstName: { en: 'Reseller' }, lastName: { en: 'Two' } };
  const adminName = { firstName: { en: 'Meena' }, lastName: { en: 'Joshi' } };
  await tx
    .insert(userProfiles)
    .values([
      { userId: SEED_IDS.USER_RESELLER_2, ...resellerName, ...BY },
      { userId: SEED_IDS.USER_ADMIN_INST3, ...adminName, ...BY },
    ])
    .onConflictDoNothing();
  await seedTenantUserProfile(tx, {
    tenantId: SEED_IDS.INSTITUTE_3,
    userId: SEED_IDS.USER_ADMIN_INST3,
    ...adminName,
  });

  await tx
    .insert(resellerMemberships)
    .values({
      id: SEED_IDS.RESELLER_MEMBERSHIP_RESELLER_2,
      userId: SEED_IDS.USER_RESELLER_2,
      resellerId: SEED_IDS.RESELLER_2,
      roleId: SEED_IDS.ROLE_RESELLER_2_FULL_ADMIN,
      ...BY,
    })
    .onConflictDoNothing();
  await tx
    .insert(memberships)
    .values({
      id: SEED_IDS.MEMBERSHIP_ADMIN_INST3,
      userId: SEED_IDS.USER_ADMIN_INST3,
      tenantId: SEED_IDS.INSTITUTE_3,
      roleId: SEED_IDS.ROLE_ADMIN_INST3,
      ...BY,
    })
    .onConflictDoNothing();
}
