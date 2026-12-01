import { type AssignableRole, canAssignStaffRole, canReplaceStaffRole } from '@roviq/common-types';
import {
  type DrizzleDB,
  type I18nContent,
  memberships,
  membershipsLive,
  rolesLive,
  uniqueViolationConstraint,
} from '@roviq/database';
import { and, asc, eq, isNull } from 'drizzle-orm';

/**
 * Who may give a staff member which role, read from the database inside the caller's own
 * `withTenant` transaction: the caller's role is the one of their membership now, not the one
 * their access token names.
 */

export interface StaffRole extends AssignableRole {
  id: string;
  displayName: I18nContent;
}

/** What a role change of one member is refused for. */
export type RoleChangeRefusal =
  | 'member_not_found'
  | 'own_role'
  | 'member_protected'
  | 'role_not_found'
  | 'role_not_assignable'
  | 'already_held';

export type RoleChangeResult =
  | { kind: RoleChangeRefusal }
  | { kind: 'ok'; previous: StaffRole; current: StaffRole };

const ROLE_COLUMNS = {
  id: rolesLive.id,
  displayName: rolesLive.name,
  isDefault: rolesLive.isDefault,
  abilities: rolesLive.abilities,
};

interface RoleRow {
  id: string;
  displayName: I18nContent;
  isDefault: boolean;
  abilities: AssignableRole['abilities'] | null;
}

// Default roles carry their key as the English name; the server matches on it.
const toStaffRole = (row: RoleRow): StaffRole => ({
  ...row,
  name: row.displayName.en ?? '',
  abilities: row.abilities ?? [],
});

/** The role of the caller's own live, active membership; null when it has ended. */
async function readActorRole(tx: DrizzleDB, membershipId: string): Promise<StaffRole | null> {
  const [row] = await tx
    .select(ROLE_COLUMNS)
    .from(membershipsLive)
    .innerJoin(rolesLive, eq(rolesLive.id, membershipsLive.roleId))
    .where(and(eq(membershipsLive.id, membershipId), eq(membershipsLive.status, 'ACTIVE')))
    .limit(1);
  return row ? toStaffRole(row as RoleRow) : null;
}

/** A role of this institute; one of another institute, or of none, is not found. */
async function readInstituteRole(
  tx: DrizzleDB,
  tenantId: string,
  roleId: string,
): Promise<StaffRole | null> {
  const [row] = await tx
    .select(ROLE_COLUMNS)
    .from(rolesLive)
    .where(
      and(
        eq(rolesLive.id, roleId),
        eq(rolesLive.tenantId, tenantId),
        eq(rolesLive.scope, 'institute'),
      ),
    )
    .limit(1);
  return row ? toStaffRole(row as RoleRow) : null;
}

/** Whether the caller may give `roleId` to a staff member of their institute. */
export async function decideRoleAssignment(
  tx: DrizzleDB,
  params: { tenantId: string; actorMembershipId: string; roleId: string },
): Promise<{ kind: 'ok'; role: StaffRole } | { kind: 'role_not_found' | 'role_not_assignable' }> {
  const role = await readInstituteRole(tx, params.tenantId, params.roleId);
  if (!role) return { kind: 'role_not_found' };
  const actor = await readActorRole(tx, params.actorMembershipId);
  return actor && canAssignStaffRole(actor, role)
    ? { kind: 'ok', role }
    : { kind: 'role_not_assignable' };
}

/** The roles the caller may give a staff member, by name. */
export async function listAssignableRoles(
  tx: DrizzleDB,
  params: { tenantId: string; actorMembershipId: string },
): Promise<StaffRole[]> {
  const actor = await readActorRole(tx, params.actorMembershipId);
  if (!actor) return [];
  const rows = await tx
    .select(ROLE_COLUMNS)
    .from(rolesLive)
    .where(and(eq(rolesLive.tenantId, params.tenantId), eq(rolesLive.scope, 'institute')))
    .orderBy(asc(rolesLive.name));
  return (rows as RoleRow[]).map(toStaffRole).filter((role) => canAssignStaffRole(actor, role));
}

/** Why the caller may not change this member's role, or the member's role now. */
export async function decideRoleReplacement(
  tx: DrizzleDB,
  params: { membershipId: string; actorMembershipId: string; actorUserId: string },
): Promise<
  | { kind: 'ok'; current: StaffRole }
  | { kind: 'member_not_found' | 'own_role' | 'member_protected' }
> {
  const [member] = await tx
    .select({ userId: memberships.userId, roleId: memberships.roleId })
    .from(memberships) // allow-base-read: FOR UPDATE needs the table, not the view
    .where(and(eq(memberships.id, params.membershipId), isNull(memberships.deletedAt)))
    .for('update');
  if (!member) return { kind: 'member_not_found' };
  if (member.userId === params.actorUserId || params.membershipId === params.actorMembershipId) {
    return { kind: 'own_role' };
  }
  const [row] = await tx
    .select(ROLE_COLUMNS)
    .from(rolesLive)
    .where(eq(rolesLive.id, member.roleId))
    .limit(1);
  const actor = await readActorRole(tx, params.actorMembershipId);
  if (!row || !actor) return { kind: 'member_protected' };
  const current = toStaffRole(row as RoleRow);
  return canReplaceStaffRole(actor, current)
    ? { kind: 'ok', current }
    : { kind: 'member_protected' };
}

/** Changes one member's role after every rule; the row is locked until the commit. */
export async function changeMemberRole(
  tx: DrizzleDB,
  params: {
    tenantId: string;
    membershipId: string;
    roleId: string;
    actorMembershipId: string;
    actorUserId: string;
  },
): Promise<RoleChangeResult> {
  const replacement = await decideRoleReplacement(tx, params);
  if (replacement.kind !== 'ok') return replacement;
  const assignment = await decideRoleAssignment(tx, params);
  if (assignment.kind !== 'ok') return assignment;
  if (assignment.role.id !== replacement.current.id) {
    await tx
      .update(memberships)
      .set({ roleId: assignment.role.id, updatedBy: params.actorUserId })
      .where(eq(memberships.id, params.membershipId));
  }
  return { kind: 'ok', previous: replacement.current, current: assignment.role };
}

/** The person already has a row for this role: one membership per person, institute and role. */
export function isRoleAlreadyHeld(error: unknown): boolean {
  return uniqueViolationConstraint(error) === 'memberships_user_id_tenant_id_role_id_key';
}
