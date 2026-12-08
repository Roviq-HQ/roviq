import type { RoleChangeResult, StaffRole } from '../role-assignment.ts';
import type {
  InstituteRoleChange,
  NewInstituteMembership,
  NewPlatformMembership,
  NewResellerMembership,
  NewUserProfile,
  NewUserRecord,
  UserContactRow,
  UserEmailMatch,
} from './types.ts';

/** Queries behind IdentityService: users, memberships, profiles and phones. */
export abstract class IdentityRepository {
  /** Soft-deleted users included: the email stays globally unique after deletion. */
  abstract findUsersByEmail(email: string): Promise<UserEmailMatch[]>;
  /** Soft-deleted users included. */
  abstract usernameExists(username: string): Promise<boolean>;
  abstract verifiedPhoneExists(phone: { countryCode: string; number: string }): Promise<boolean>;
  /** Leaves an existing profile untouched. */
  abstract insertUserProfileIfMissing(profile: NewUserProfile): Promise<void>;
  /** User and primary phone read in one transaction; null when the user is gone. */
  abstract findUserContact(userId: string): Promise<UserContactRow | null>;
  /**
   * In one transaction: deletes the user, its phones and its account profile, but only when it
   * has never been used: no membership of any scope (deleted ones count; a session needs one)
   * and a password it never changed. Returns false and deletes nothing otherwise.
   */
  abstract deleteUnusedUser(userId: string): Promise<boolean>;
  abstract wasCreatedByReseller(userId: string, resellerId: string): Promise<boolean>;
  /**
   * In one transaction: replaces the hash only while `must_change_password` is still true and
   * the user is live, raising `token_version` in the same statement, then revokes every live
   * refresh token. Returns the new token version, or null when no row matched.
   */
  abstract replaceTempPassword(
    userId: string,
    passwordHash: string,
    actorId: string,
  ): Promise<number | null>;
  abstract findInstituteMembershipId(
    userId: string,
    tenantId: string,
    roleId: string,
  ): Promise<string | null>;
  /** The account and its primary phone, in one transaction. Returns the user id. */
  abstract insertUser(user: NewUserRecord): Promise<string>;
  /**
   * In one institute transaction: the membership, then the institute's own copy of the
   * account name when the account has a profile. Returns the membership id.
   */
  abstract insertInstituteMembership(membership: NewInstituteMembership): Promise<string>;
  /**
   * The same two writes as the platform, only when the institute's `first_admin_user_id` is this
   * user. Null when it is not.
   */
  abstract insertFirstAdminMembership(membership: NewInstituteMembership): Promise<string | null>;
  /** The roles the caller may give a staff member of the institute. */
  abstract listAssignableRoles(tenantId: string, actorMembershipId: string): Promise<StaffRole[]>;
  /** Whether the caller may give the role; nothing is written. */
  abstract checkRoleAssignment(
    tenantId: string,
    actorMembershipId: string,
    roleId: string,
  ): Promise<'ok' | 'role_not_found' | 'role_not_assignable'>;
  /** Whether the caller may change this member's role; nothing is written. */
  abstract checkRoleReplacement(
    member: Omit<InstituteRoleChange, 'roleId'>,
  ): Promise<'ok' | 'member_not_found' | 'own_role' | 'member_protected'>;
  /** The rules and the write in one institute transaction, with the member's row locked. */
  abstract changeInstituteRole(change: InstituteRoleChange): Promise<RoleChangeResult>;
  abstract insertResellerMembership(membership: NewResellerMembership): Promise<string>;
  abstract insertPlatformMembership(membership: NewPlatformMembership): Promise<string>;
}
