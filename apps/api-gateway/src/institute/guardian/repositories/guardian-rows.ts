import { DefaultRoles } from '@roviq/common-types';
import {
  type DrizzleDB,
  GUARDIAN_PROFILE_COLUMNS,
  guardianProfiles,
  namedColumns,
  rolesLive,
} from '@roviq/database';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { insertOrRestoreMembership } from '../../../auth/membership-lifecycle';
import { ensureTenantUserProfile } from '../../../auth/tenant-user-profile';
import type {
  CreateGuardianLinkData,
  CreateGuardianMembershipData,
  CreateGuardianProfileData,
  GuardianProfileRow,
} from './types';

/**
 * The rows of a guardian, written inside the caller's `withTenant` transaction: by the guardian
 * operations and by a student's admission with their guardian.
 */

/** The institute's Parent role, matched on its English name. */
export async function findParentRoleId(tx: DrizzleDB, tenantId: string): Promise<string | null> {
  const [role] = await tx
    .select({ id: rolesLive.id })
    .from(rolesLive)
    .where(
      and(eq(rolesLive.tenantId, tenantId), sql`${rolesLive.name}->>'en' = ${DefaultRoles.Parent}`),
    )
    .limit(1);
  return role?.id ?? null;
}

/** Membership plus the institute's copy of the person's details. */
export async function insertGuardianMembership(
  tx: DrizzleDB,
  data: CreateGuardianMembershipData,
): Promise<string> {
  const { tenantId, userId, actorId } = data;
  const membershipId = await insertOrRestoreMembership(tx, {
    userId,
    tenantId,
    roleId: data.roleId,
    abilities: [],
    actorId,
  });
  await ensureTenantUserProfile(tx, { tenantId, userId, actorId, ...data.profile });
  return membershipId;
}

export async function insertGuardianProfile(
  tx: DrizzleDB,
  data: CreateGuardianProfileData,
): Promise<GuardianProfileRow> {
  const [row] = await tx
    .insert(guardianProfiles)
    .values({
      userId: data.userId,
      membershipId: data.membershipId,
      tenantId: data.tenantId,
      occupation: data.occupation,
      organization: data.organization,
      educationLevel: data.educationLevel,
      createdBy: data.actorId,
      updatedBy: data.actorId,
    })
    .returning(namedColumns(guardianProfiles, GUARDIAN_PROFILE_COLUMNS));
  return row;
}

/** The values of a new link, the same whichever operation writes it. */
export function guardianLinkValues(data: CreateGuardianLinkData) {
  return {
    createdBy: data.actorId,
    updatedBy: data.actorId,
    tenantId: data.tenantId,
    studentProfileId: data.studentProfileId,
    guardianProfileId: data.guardianProfileId,
    relationship: data.relationship,
    isPrimaryContact: data.isPrimaryContact,
    isEmergencyContact: data.isEmergencyContact,
    canPickup: data.canPickup,
    livesWith: data.livesWith,
  };
}

/** Whether the guardian is a live one of this institute; kept from being deleted until the commit. */
export async function lockGuardian(tx: DrizzleDB, guardianProfileId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: guardianProfiles.id })
    .from(guardianProfiles) // allow-base-read: a row lock needs the table, not the view
    .where(and(eq(guardianProfiles.id, guardianProfileId), isNull(guardianProfiles.deletedAt)))
    .for('share');
  return rows.length > 0;
}
