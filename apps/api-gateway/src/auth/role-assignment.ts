import { type AssignableRole, canAssignStaffRole, canReplaceStaffRole } from '@roviq/common-types';
import {
  type DrizzleDB,
  type I18nContent,
  memberships,
  roles,
  rolesLive,
  uniqueViolationConstraint,
} from '@roviq/database';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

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

/**
 * `write` locks every row the decision rests on until the commit, so a role that is lowered,
 * edited or deleted at the same moment cannot pass the check with its old value.
 */
export type RoleDecisionMode = 'read' | 'write';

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

interface MemberRow {
  id: string;
  userId: string;
  roleId: string;
  status: string;
}

/** The named live memberships; in `write` mode locked in id order, so two changes cannot deadlock. */
async function readMembers(
  tx: DrizzleDB,
  membershipIds: string[],
  mode: RoleDecisionMode,
): Promise<Map<string, MemberRow>> {
  const query = tx
    .select({
      id: memberships.id,
      userId: memberships.userId,
      roleId: memberships.roleId,
      status: memberships.status,
    })
    .from(memberships) // allow-base-read: a row lock needs the table, not the view
    .where(and(inArray(memberships.id, membershipIds), isNull(memberships.deletedAt)))
    .orderBy(asc(memberships.id));
  const rows = mode === 'write' ? await query.for('no key update') : await query;
  return new Map(rows.map((row) => [row.id, row]));
}

async function readRole(
  tx: DrizzleDB,
  roleId: string,
  mode: RoleDecisionMode,
): Promise<StaffRole | null> {
  if (mode === 'write') {
    await tx
      .select({ id: roles.id })
      .from(roles) // allow-base-read: a row lock needs the table, not the view
      .where(eq(roles.id, roleId))
      .for('share');
  }
  const [row] = await tx
    .select(ROLE_COLUMNS)
    .from(rolesLive)
    .where(eq(rolesLive.id, roleId))
    .limit(1);
  return row ? toStaffRole(row as RoleRow) : null;
}

/** The role of the caller's own live, active membership; null when it has ended. */
async function readActorRole(
  tx: DrizzleDB,
  membershipId: string,
  mode: RoleDecisionMode,
): Promise<StaffRole | null> {
  const actor = (await readMembers(tx, [membershipId], mode)).get(membershipId);
  return actor?.status === 'ACTIVE' ? readRole(tx, actor.roleId, mode) : null;
}

/** Roles of the institute's people: never a role of its own, like the one bots hold. */
const instituteRoles = (tenantId: string) =>
  and(
    eq(rolesLive.tenantId, tenantId),
    eq(rolesLive.scope, 'institute'),
    eq(rolesLive.isSystem, false),
  );

/** A role of this institute; one of another institute, or of none, is not found. */
async function readInstituteRole(
  tx: DrizzleDB,
  tenantId: string,
  roleId: string,
  mode: RoleDecisionMode,
): Promise<StaffRole | null> {
  const [row] = await tx
    .select({ id: rolesLive.id })
    .from(rolesLive)
    .where(and(eq(rolesLive.id, roleId), instituteRoles(tenantId)))
    .limit(1);
  return row ? readRole(tx, row.id, mode) : null;
}

/** Whether the caller may give `roleId` to a staff member of their institute. */
export async function decideRoleAssignment(
  tx: DrizzleDB,
  params: { tenantId: string; actorMembershipId: string; roleId: string },
  mode: RoleDecisionMode,
): Promise<{ kind: 'ok'; role: StaffRole } | { kind: 'role_not_found' | 'role_not_assignable' }> {
  const actor = await readActorRole(tx, params.actorMembershipId, mode);
  const role = await readInstituteRole(tx, params.tenantId, params.roleId, mode);
  if (!role) return { kind: 'role_not_found' };
  return actor && canAssignStaffRole(actor, role)
    ? { kind: 'ok', role }
    : { kind: 'role_not_assignable' };
}

/** The roles the caller may give a staff member, by name. */
export async function listAssignableRoles(
  tx: DrizzleDB,
  params: { tenantId: string; actorMembershipId: string },
): Promise<StaffRole[]> {
  const actor = await readActorRole(tx, params.actorMembershipId, 'read');
  if (!actor) return [];
  const rows = await tx
    .select(ROLE_COLUMNS)
    .from(rolesLive)
    .where(instituteRoles(params.tenantId))
    .orderBy(asc(rolesLive.name));
  return (rows as RoleRow[]).map(toStaffRole).filter((role) => canAssignStaffRole(actor, role));
}

/** Why the caller may not change this member's role, or the member's role now. */
export async function decideRoleReplacement(
  tx: DrizzleDB,
  params: { membershipId: string; actorMembershipId: string; actorUserId: string },
  mode: RoleDecisionMode,
): Promise<
  | { kind: 'ok'; current: StaffRole }
  | { kind: 'member_not_found' | 'own_role' | 'member_protected' }
> {
  const members = await readMembers(tx, [params.membershipId, params.actorMembershipId], mode);
  const member = members.get(params.membershipId);
  if (!member) return { kind: 'member_not_found' };
  if (member.userId === params.actorUserId || params.membershipId === params.actorMembershipId) {
    return { kind: 'own_role' };
  }
  const current = await readRole(tx, member.roleId, mode);
  const actor = await readActorRole(tx, params.actorMembershipId, mode);
  if (!current || !actor) return { kind: 'member_protected' };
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
  const replacement = await decideRoleReplacement(tx, params, 'write');
  if (replacement.kind !== 'ok') return replacement;
  const assignment = await decideRoleAssignment(tx, params, 'write');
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
