// A demo staff member of Institute 1 with a sign-in: account, both profiles, membership
// and staff profile. Safe to run again.
import { hash } from '@node-rs/argon2';
import { sql } from 'drizzle-orm';
import {
  authProviders,
  memberships,
  SYSTEM_USER_ID,
  staffProfiles,
  userProfiles,
  users,
} from '../../index.ts';
import type { DrizzleDB } from '../../providers.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';

// Seeded people own their addresses: their email can identify them when a role is granted.
const SEED_EMAIL_VERIFIED_AT = new Date('2026-01-01T00:00:00Z');

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

export interface DemoStaffUser {
  userId: string;
  membershipId: string;
  staffProfileId: string;
  roleId: string;
  credentials: { username: string; password: string };
  email: string;
  name: Pick<typeof userProfiles.$inferInsert, 'firstName' | 'lastName'>;
  gender: 'MALE' | 'FEMALE';
  employeeId: string;
  designation: string;
  dateOfJoining: string;
}

export async function seedDemoStaffUser(
  tx: DrizzleDB,
  inst1Id: string,
  staff: DemoStaffUser,
): Promise<void> {
  const [user] = await tx
    .insert(users)
    .values({
      id: staff.userId,
      username: staff.credentials.username,
      email: staff.email,
      passwordHash: await hash(staff.credentials.password),
      emailVerifiedAt: SEED_EMAIL_VERIFIED_AT,
      ...BY,
    })
    .onConflictDoUpdate({ target: users.username, set: { updatedAt: new Date() } })
    .returning({ id: users.id });

  await tx
    .insert(userProfiles)
    .values({ userId: user.id, ...staff.name, gender: staff.gender, ...BY })
    .onConflictDoNothing();
  await seedTenantUserProfile(tx, {
    tenantId: inst1Id,
    userId: user.id,
    ...staff.name,
    gender: staff.gender,
  });

  await tx
    .insert(memberships)
    .values({
      id: staff.membershipId,
      userId: user.id,
      tenantId: inst1Id,
      roleId: staff.roleId,
      ...BY,
    })
    .onConflictDoUpdate({
      target: [memberships.userId, memberships.tenantId, memberships.roleId],
      set: { updatedAt: new Date() },
    });

  await tx
    .insert(authProviders)
    .values({ userId: user.id, provider: 'password', providerUserId: user.id, ...BY })
    .onConflictDoUpdate({
      target: [authProviders.provider, authProviders.providerUserId],
      targetWhere: sql`deleted_at IS NULL`,
      set: { updatedAt: new Date() },
    });

  await tx
    .insert(staffProfiles)
    .values({
      id: staff.staffProfileId,
      userId: user.id,
      membershipId: staff.membershipId,
      tenantId: inst1Id,
      employeeId: staff.employeeId,
      designation: staff.designation,
      employmentType: 'REGULAR',
      dateOfJoining: staff.dateOfJoining,
      isClassTeacher: false,
      ...BY,
    })
    .onConflictDoNothing({ target: staffProfiles.id });
}
