import { Inject, Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutesLive,
  mapUniqueViolation,
  memberships,
  membershipsLive,
  mkAdminCtx,
  mkInstituteCtx,
  mkResellerCtx,
  phoneNumbers,
  phoneNumbersLive,
  platformMemberships,
  refreshTokens,
  resellerMemberships,
  resellerMembershipsLive,
  type UniqueViolationErrors,
  userProfiles,
  userProfilesLive,
  users,
  usersLive,
  withAdmin,
  withReseller,
  withTenant,
} from '@roviq/database';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { insertOrRestoreMembership } from '../membership-lifecycle.ts';
import {
  changeMemberRole,
  decideRoleAssignment,
  decideRoleReplacement,
  isRoleAlreadyHeld,
  listAssignableRoles,
  type RoleChangeResult,
  type StaffRole,
} from '../role-assignment.ts';
import { ensureTenantUserProfile } from '../tenant-user-profile.ts';
import { IdentityRepository } from './identity.repository.ts';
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

// The team invite checks first; only a second invite running at once gets here.
const RESELLER_MEMBER_TAKEN: UniqueViolationErrors = {
  uq_reseller_membership: () =>
    new BusinessException(
      ErrorCode.TEAM_MEMBER_ALREADY_EXISTS,
      'This person is already on the team',
    ),
};

// Only the email can be taken here: usernames are generated, or checked first where the email
// is the username.
const EMAIL_TAKEN: UniqueViolationErrors = {
  users_email_key: () =>
    new BusinessException(ErrorCode.EMAIL_TAKEN, 'This email is already used by an account'),
};

/**
 * The membership, then the institute's own copy of the account name when the account has a
 * profile. Returns the membership id.
 */
async function insertMembershipWithProfile(
  tx: DrizzleDB,
  input: NewInstituteMembership,
): Promise<string> {
  const membershipId = await insertOrRestoreMembership(tx, input);
  // The institute's own copy of the person's name starts from the account name.
  const [account] = await tx
    .select({ firstName: userProfilesLive.firstName, lastName: userProfilesLive.lastName })
    .from(userProfilesLive)
    .where(eq(userProfilesLive.userId, input.userId))
    .limit(1);
  if (account) {
    await ensureTenantUserProfile(tx, {
      tenantId: input.tenantId,
      userId: input.userId,
      actorId: input.actorId,
      firstName: account.firstName,
      lastName: account.lastName,
    });
  }
  return membershipId;
}

@Injectable()
export class IdentityDrizzleRepository extends IdentityRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findUsersByEmail(email: string): Promise<UserEmailMatch[]> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), (tx) =>
      tx
        .select({
          id: users.id,
          deletedAt: users.deletedAt,
          emailVerifiedAt: users.emailVerifiedAt,
          createdBy: users.createdBy,
        })
        .from(users) // allow-base-read: a soft-deleted user still owns its email
        .where(sql`lower(${users.email}) = lower(${email})`)
        .orderBy(users.id),
    );
  }

  async usernameExists(username: string): Promise<boolean> {
    const [row] = await withAdmin(this.db, mkAdminCtx('service:identity'), (tx) =>
      tx
        .select({ id: users.id })
        .from(users) // allow-base-read: a soft-deleted user still owns its username
        .where(eq(users.username, username))
        .limit(1),
    );
    return row !== undefined;
  }

  async verifiedPhoneExists(phone: { countryCode: string; number: string }): Promise<boolean> {
    const [row] = await withAdmin(this.db, mkAdminCtx('service:identity'), (tx) =>
      tx
        .select({ id: phoneNumbersLive.id })
        .from(phoneNumbersLive)
        .where(
          and(
            eq(phoneNumbersLive.countryCode, phone.countryCode),
            eq(phoneNumbersLive.number, phone.number),
            eq(phoneNumbersLive.isVerified, true),
          ),
        )
        .limit(1),
    );
    return row !== undefined;
  }

  async insertUserProfileIfMissing(profile: NewUserProfile): Promise<void> {
    await withAdmin(this.db, mkAdminCtx('service:identity'), (tx) =>
      tx
        .insert(userProfiles)
        .values({
          userId: profile.userId,
          firstName: profile.firstName,
          lastName: profile.lastName,
          createdBy: profile.actorId,
          updatedBy: profile.actorId,
        })
        .onConflictDoNothing(),
    );
  }

  async findUserContact(userId: string): Promise<UserContactRow | null> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      const [user] = await tx
        .select({
          email: usersLive.email,
          username: usersLive.username,
          mustChangePassword: usersLive.mustChangePassword,
          firstName: userProfilesLive.firstName,
          lastName: userProfilesLive.lastName,
        })
        .from(usersLive)
        .leftJoin(userProfilesLive, eq(userProfilesLive.userId, usersLive.id))
        .where(eq(usersLive.id, userId))
        .limit(1);
      if (!user) return null;
      const [phone] = await tx
        .select({ countryCode: phoneNumbersLive.countryCode, number: phoneNumbersLive.number })
        .from(phoneNumbersLive)
        .where(eq(phoneNumbersLive.userId, userId))
        .orderBy(desc(phoneNumbersLive.isPrimary), asc(phoneNumbersLive.createdAt))
        .limit(1);
      return { ...user, phone: phone ?? null };
    });
  }

  async deleteUnusedUser(userId: string): Promise<boolean> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      const [user] = await tx
        .select({ passwordChangedAt: users.passwordChangedAt })
        .from(users) // allow-base-read: a soft-deleted account is not a new one and is refused
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .for('update');
      if (!user || user.passwordChangedAt) return false;
      // A deleted membership is still a use, so these read base tables. A session needs a
      // membership, so no session can exist without one of these rows.
      const uses = [
        await tx
          .select({ id: memberships.id })
          .from(memberships) // allow-base-read: deleted memberships count as use
          .where(eq(memberships.userId, userId))
          .limit(1),
        await tx
          .select({ id: resellerMemberships.id })
          .from(resellerMemberships) // allow-base-read: deleted memberships count as use
          .where(eq(resellerMemberships.userId, userId))
          .limit(1),
        await tx
          .select({ id: platformMemberships.id })
          .from(platformMemberships) // allow-base-read: deleted memberships count as use
          .where(eq(platformMemberships.userId, userId))
          .limit(1),
      ];
      if (uses.some((rows) => rows.length > 0)) return false;
      await tx.delete(phoneNumbers).where(eq(phoneNumbers.userId, userId));
      await tx.delete(userProfiles).where(eq(userProfiles.userId, userId));
      await tx.delete(users).where(eq(users.id, userId));
      return true;
    });
  }

  async wasCreatedByReseller(userId: string, resellerId: string): Promise<boolean> {
    const rows = await withAdmin(this.db, mkAdminCtx('service:identity'), (tx) =>
      tx
        .select({ id: usersLive.id })
        .from(usersLive)
        .innerJoin(resellerMembershipsLive, eq(resellerMembershipsLive.userId, usersLive.createdBy))
        .where(and(eq(usersLive.id, userId), eq(resellerMembershipsLive.resellerId, resellerId)))
        .limit(1),
    );
    return rows.length > 0;
  }

  async replaceTempPassword(
    userId: string,
    passwordHash: string,
    actorId: string,
  ): Promise<number | null> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: true,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedBy: actorId,
        })
        .where(
          and(eq(users.id, userId), eq(users.mustChangePassword, true), isNull(users.deletedAt)),
        )
        .returning({ tokenVersion: users.tokenVersion });
      if (!row) return null;
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGE' })
        .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
      return row.tokenVersion;
    });
  }

  async findInstituteMembershipId(
    userId: string,
    tenantId: string,
    roleId: string,
  ): Promise<string | null> {
    const [row] = await withTenant(this.db, mkInstituteCtx(tenantId, 'service:identity'), (tx) =>
      tx
        .select({ id: membershipsLive.id })
        .from(membershipsLive)
        .where(
          and(
            eq(membershipsLive.userId, userId),
            eq(membershipsLive.tenantId, tenantId),
            eq(membershipsLive.roleId, roleId),
          ),
        )
        .limit(1),
    );
    return row ? row.id : null;
  }

  async insertUser(user: NewUserRecord): Promise<string> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      const [row] = await tx
        .insert(users)
        .values({
          createdBy: user.actorId,
          updatedBy: user.actorId,
          email: user.email,
          username: user.username,
          passwordHash: user.passwordHash,
          mustChangePassword: true,
          originTenantId: user.originTenantId,
        })
        .returning({ id: users.id });
      if (user.phone) {
        await tx.insert(phoneNumbers).values({
          createdBy: user.actorId,
          updatedBy: user.actorId,
          userId: row.id,
          countryCode: user.phone.countryCode,
          number: user.phone.number,
          isPrimary: true,
          label: 'personal',
        });
      }
      return row.id;
    }).catch(mapUniqueViolation(EMAIL_TAKEN));
  }

  async insertInstituteMembership(input: NewInstituteMembership): Promise<string> {
    return withTenant(this.db, mkInstituteCtx(input.tenantId, 'service:identity'), (tx) =>
      insertMembershipWithProfile(tx, input),
    );
  }

  async listAssignableRoles(tenantId: string, actorMembershipId: string): Promise<StaffRole[]> {
    return withTenant(this.db, mkInstituteCtx(tenantId, 'service:identity'), (tx) =>
      listAssignableRoles(tx, { tenantId, actorMembershipId }),
    );
  }

  async checkRoleAssignment(tenantId: string, actorMembershipId: string, roleId: string) {
    return withTenant(this.db, mkInstituteCtx(tenantId, 'service:identity'), async (tx) => {
      const decision = await decideRoleAssignment(
        tx,
        { tenantId, actorMembershipId, roleId },
        'read',
      );
      return decision.kind;
    });
  }

  async checkRoleReplacement(member: Omit<InstituteRoleChange, 'roleId'>) {
    return withTenant(this.db, mkInstituteCtx(member.tenantId, 'service:identity'), async (tx) => {
      const decision = await decideRoleReplacement(tx, member, 'read');
      return decision.kind;
    });
  }

  async changeInstituteRole(change: InstituteRoleChange): Promise<RoleChangeResult> {
    try {
      return await withTenant(this.db, mkInstituteCtx(change.tenantId, 'service:identity'), (tx) =>
        changeMemberRole(tx, change),
      );
    } catch (error) {
      if (isRoleAlreadyHeld(error)) return { kind: 'already_held' };
      throw error;
    }
  }

  async insertFirstAdminMembership(input: NewInstituteMembership): Promise<string | null> {
    return withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      const [institute] = await tx
        .select({ id: institutesLive.id })
        .from(institutesLive)
        .where(
          and(
            eq(institutesLive.id, input.tenantId),
            eq(institutesLive.firstAdminUserId, input.userId),
          ),
        )
        .limit(1);
      if (!institute) return null;
      return insertMembershipWithProfile(tx, input);
    });
  }

  async insertResellerMembership(input: NewResellerMembership): Promise<string> {
    const resellerId = input.resellerId;
    const [row] = await withReseller(
      this.db,
      mkResellerCtx(resellerId, 'service:identity'),
      async (tx) => {
        return tx
          .insert(resellerMemberships)
          .values({
            createdBy: input.actorId,
            updatedBy: input.actorId,
            userId: input.userId,
            resellerId,
            roleId: input.roleId,
            isActive: true,
            abilities: input.abilities,
          })
          .returning({ id: resellerMemberships.id });
      },
    ).catch(mapUniqueViolation(RESELLER_MEMBER_TAKEN));
    return row.id;
  }

  async insertPlatformMembership(input: NewPlatformMembership): Promise<string> {
    const [row] = await withAdmin(this.db, mkAdminCtx('service:identity'), async (tx) => {
      return tx
        .insert(platformMemberships)
        .values({
          createdBy: input.actorId,
          updatedBy: input.actorId,
          userId: input.userId,
          roleId: input.roleId,
          isActive: true,
          abilities: input.abilities,
        })
        .returning({ id: platformMemberships.id });
    });
    return row.id;
  }
}
