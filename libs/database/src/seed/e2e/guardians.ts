// libs/database/src/seed/e2e/guardians.ts
import { hash } from '@node-rs/argon2';
import { DefaultRoles } from '@roviq/common-types';
import { and, isNull, sql } from 'drizzle-orm';
import {
  authProviders,
  guardianProfiles,
  memberships,
  roles,
  SYSTEM_USER_ID,
  studentGuardianLinks,
  userProfiles,
  users,
} from '../../index.ts';
import type { DrizzleDB } from '../../providers.ts';
import { SEED_CREDENTIALS } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';

// Seeded people own their addresses: their email can identify them when a role is granted.
const SEED_EMAIL_VERIFIED_AT = new Date('2026-01-01T00:00:00Z');

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

export async function seedE2eGuardians(tx: DrizzleDB, instituteId: string): Promise<void> {
  const parentRoleRows = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        sql`${roles.tenantId} = ${instituteId}::uuid`,
        sql`${roles.name}->>'en' = ${DefaultRoles.Parent}`,
        isNull(roles.deletedAt),
      ),
    )
    .limit(1);
  const parentRoleId = parentRoleRows[0]?.id;
  if (!parentRoleId) {
    throw new Error(`parent role not found for institute ${instituteId} — run demo seed first`);
  }

  const guardianPassword = await hash(SEED_CREDENTIALS.GUARDIAN_2.password);

  const newGuardians = [
    {
      userId: SEED_IDS.USER_GUARDIAN_2,
      membershipId: SEED_IDS.MEMBERSHIP_GUARDIAN_2,
      profileId: SEED_IDS.GUARDIAN_PROFILE_2,
      username: SEED_CREDENTIALS.GUARDIAN_2.username,
      email: 'guardian2@example.com',
      firstName: { en: 'Sunita', hi: 'सुनीता' },
      lastName: { en: 'Patel', hi: 'पटेल' },
      occupation: 'Teacher',
    },
    {
      userId: SEED_IDS.USER_GUARDIAN_3,
      membershipId: SEED_IDS.MEMBERSHIP_GUARDIAN_3,
      profileId: SEED_IDS.GUARDIAN_PROFILE_3,
      username: SEED_CREDENTIALS.GUARDIAN_3.username,
      email: 'guardian3@example.com',
      firstName: { en: 'Anil', hi: 'अनिल' },
      lastName: { en: 'Verma', hi: 'वर्मा' },
      occupation: 'Business',
    },
  ];

  await tx
    .insert(users)
    .values(
      newGuardians.map((g) => ({
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: g.userId,
        username: g.username,
        email: g.email,
        passwordHash: guardianPassword,
        emailVerifiedAt: SEED_EMAIL_VERIFIED_AT,
      })),
    )
    .onConflictDoNothing({ target: users.id });

  await tx
    .insert(userProfiles)
    .values(
      newGuardians.map((g) => ({
        userId: g.userId,
        firstName: g.firstName,
        lastName: g.lastName,
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      })),
    )
    .onConflictDoNothing();
  for (const g of newGuardians) {
    await seedTenantUserProfile(tx, {
      tenantId: instituteId,
      userId: g.userId,
      firstName: g.firstName,
      lastName: g.lastName,
    });
  }

  await tx
    .insert(memberships)
    .values(
      newGuardians.map((g) => ({
        id: g.membershipId,
        userId: g.userId,
        tenantId: instituteId,
        roleId: parentRoleId,
        ...BY,
      })),
    )
    .onConflictDoNothing({ target: memberships.id });

  await tx
    .insert(authProviders)
    .values(
      newGuardians.map((g) => ({
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        userId: g.userId,
        provider: 'password',
        providerUserId: g.userId,
      })),
    )
    .onConflictDoNothing();

  await tx
    .insert(guardianProfiles)
    .values(
      newGuardians.map((g) => ({
        id: g.profileId,
        userId: g.userId,
        membershipId: g.membershipId,
        tenantId: instituteId,
        occupation: g.occupation,
        ...BY,
      })),
    )
    .onConflictDoNothing({ target: guardianProfiles.id });

  // 4 new links — guardian1→student2 (sibling cross-family), guardian2 to 2&3, guardian3 to 4.
  await tx
    .insert(studentGuardianLinks)
    .values([
      {
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: SEED_IDS.LINK_G1_S2,
        tenantId: instituteId,
        studentProfileId: SEED_IDS.STUDENT_PROFILE_2,
        guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_1,
        relationship: 'FATHER',
        isPrimaryContact: true,
        isEmergencyContact: true,
        canPickup: true,
        livesWith: true,
      },
      {
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: SEED_IDS.LINK_G2_S2,
        tenantId: instituteId,
        studentProfileId: SEED_IDS.STUDENT_PROFILE_2,
        guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_2,
        relationship: 'MOTHER',
        isPrimaryContact: false,
        isEmergencyContact: true,
        canPickup: true,
        livesWith: true,
      },
      {
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: SEED_IDS.LINK_G2_S3,
        tenantId: instituteId,
        studentProfileId: SEED_IDS.STUDENT_PROFILE_3,
        guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_2,
        relationship: 'MOTHER',
        isPrimaryContact: true,
        isEmergencyContact: true,
        canPickup: true,
        livesWith: true,
      },
      {
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: SEED_IDS.LINK_G3_S4,
        tenantId: instituteId,
        studentProfileId: SEED_IDS.STUDENT_PROFILE_4,
        guardianProfileId: SEED_IDS.GUARDIAN_PROFILE_3,
        relationship: 'FATHER',
        isPrimaryContact: true,
        isEmergencyContact: true,
        canPickup: true,
        livesWith: true,
      },
    ])
    .onConflictDoNothing();
}
