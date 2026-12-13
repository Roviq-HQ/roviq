import { Inject, Injectable } from '@nestjs/common';
import type { SignedInUser } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutesLive,
  membershipsLive,
  mkAdminCtx,
  phoneNumbers,
  phoneNumbersLive,
  rolesLive,
  uniqueViolationConstraint,
  userProfilesLive,
  usersLive,
  withAdmin,
  withUser,
} from '@roviq/database';
import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm';
import {
  type MarkPhoneVerifiedResult,
  type OwnPhoneRecord,
  type SignInCodeAccountRecord,
  SignInCodeRepository,
} from './sign-in-code.repository.ts';

/** Rows read for one number: far above any real family, low enough to bound the query. */
const ROW_LIMIT = 200;
/** Numbers of one account that are tried for a code. */
const PHONES_PER_ACCOUNT = 5;
/** Numbers of one account listed on its own screen: far above any real person. */
const OWN_PHONE_LIMIT = 20;
const VERIFIED_NUMBER_KEY = 'phone_numbers_country_code_number_key';

const ownPhoneColumns = {
  id: phoneNumbersLive.id,
  countryCode: phoneNumbersLive.countryCode,
  number: phoneNumbersLive.number,
  isPrimary: phoneNumbersLive.isPrimary,
  isVerified: phoneNumbersLive.isVerified,
};

@Injectable()
export class SignInCodeDrizzleRepository extends SignInCodeRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findAccountsByPhone(
    phone: { countryCode: string; number: string },
    max: number,
  ): Promise<SignInCodeAccountRecord[] | null> {
    const rows = await withAdmin(this.db, mkAdminCtx('repository:sign-in-code'), (tx) =>
      tx
        .select({
          userId: usersLive.id,
          email: usersLive.email,
          emailVerifiedAt: usersLive.emailVerifiedAt,
          firstName: userProfilesLive.firstName,
          lastName: userProfilesLive.lastName,
          membershipId: membershipsLive.id,
          instituteName: institutesLive.name,
          roleName: rolesLive.name,
        })
        .from(phoneNumbersLive)
        .innerJoin(usersLive, eq(usersLive.id, phoneNumbersLive.userId))
        .innerJoin(membershipsLive, eq(membershipsLive.userId, usersLive.id))
        .innerJoin(institutesLive, eq(institutesLive.id, membershipsLive.tenantId))
        .innerJoin(rolesLive, eq(rolesLive.id, membershipsLive.roleId))
        .leftJoin(userProfilesLive, eq(userProfilesLive.userId, usersLive.id))
        .where(
          and(
            eq(phoneNumbersLive.countryCode, phone.countryCode),
            eq(phoneNumbersLive.number, phone.number),
            // A number the person typed on their own profile opens nothing until it is
            // verified: only the number the account's creator recorded does.
            or(
              eq(phoneNumbersLive.isVerified, true),
              sql`${phoneNumbersLive.updatedBy} IS DISTINCT FROM ${usersLive.id}`,
            ),
            eq(usersLive.status, 'ACTIVE'),
            eq(membershipsLive.status, 'ACTIVE'),
            eq(institutesLive.status, 'ACTIVE'),
          ),
        )
        .orderBy(asc(usersLive.id), asc(membershipsLive.createdAt), asc(membershipsLive.id))
        .limit(ROW_LIMIT),
    );

    const accounts = new Map<string, SignInCodeAccountRecord>();
    const seen = new Set<string>();
    for (const row of rows) {
      let account = accounts.get(row.userId);
      if (!account) {
        account = {
          userId: row.userId,
          firstName: row.firstName,
          lastName: row.lastName,
          institutes: [],
          verifiedEmail: row.emailVerifiedAt === null ? null : row.email,
        };
        accounts.set(row.userId, account);
      }
      // Two phone rows with one number on an account would repeat its memberships.
      if (seen.has(row.membershipId)) continue;
      seen.add(row.membershipId);
      account.institutes.push({ name: row.instituteName, roleName: row.roleName });
    }
    if (rows.length === ROW_LIMIT || accounts.size > max) return null;
    return [...accounts.values()];
  }

  async findOwnPhones(user: SignedInUser): Promise<{ countryCode: string; number: string }[]> {
    return withUser(this.db, user, 'PERSON_ONLY', (tx) =>
      tx
        .select({ countryCode: phoneNumbersLive.countryCode, number: phoneNumbersLive.number })
        .from(phoneNumbersLive)
        .where(eq(phoneNumbersLive.userId, user.userId))
        .orderBy(desc(phoneNumbersLive.isPrimary), asc(phoneNumbersLive.id))
        .limit(PHONES_PER_ACCOUNT),
    );
  }

  async listOwnPhones(user: SignedInUser): Promise<OwnPhoneRecord[]> {
    return withUser(this.db, user, 'PERSON_ONLY', (tx) =>
      tx
        .select(ownPhoneColumns)
        .from(phoneNumbersLive)
        .where(eq(phoneNumbersLive.userId, user.userId))
        .orderBy(desc(phoneNumbersLive.isPrimary), asc(phoneNumbersLive.id))
        .limit(OWN_PHONE_LIMIT),
    );
  }

  async findOwnPhone(user: SignedInUser, phoneNumberId: string): Promise<OwnPhoneRecord | null> {
    const [row] = await withUser(this.db, user, 'PERSON_ONLY', (tx) =>
      tx
        .select(ownPhoneColumns)
        .from(phoneNumbersLive)
        .where(
          and(eq(phoneNumbersLive.id, phoneNumberId), eq(phoneNumbersLive.userId, user.userId)),
        )
        .limit(1),
    );
    return row ?? null;
  }

  async markOwnPhoneVerified(
    user: SignedInUser,
    phoneNumberId: string,
    phone: { countryCode: string; number: string },
  ): Promise<MarkPhoneVerifiedResult> {
    // Ownership is read as the person; the write needs the platform role, the only one the
    // database lets set the flag. The update repeats every condition, so a change in between
    // matches no row.
    const own = await this.findOwnPhone(user, phoneNumberId);
    if (!own || own.countryCode !== phone.countryCode || own.number !== phone.number) {
      return { kind: 'changed' };
    }
    if (own.isVerified) return { kind: 'already_verified' };
    try {
      const [row] = await withAdmin(this.db, mkAdminCtx('repository:sign-in-code'), (tx) =>
        tx
          .update(phoneNumbers)
          .set({ isVerified: true, updatedBy: user.userId })
          .where(
            and(
              eq(phoneNumbers.id, phoneNumberId),
              eq(phoneNumbers.userId, user.userId),
              eq(phoneNumbers.countryCode, phone.countryCode),
              eq(phoneNumbers.number, phone.number),
              eq(phoneNumbers.isVerified, false),
              isNull(phoneNumbers.deletedAt),
            ),
          )
          .returning({
            id: phoneNumbers.id,
            countryCode: phoneNumbers.countryCode,
            number: phoneNumbers.number,
            isPrimary: phoneNumbers.isPrimary,
            isVerified: phoneNumbers.isVerified,
          }),
      );
      return row ? { kind: 'verified', phone: row } : { kind: 'changed' };
    } catch (error) {
      if (uniqueViolationConstraint(error) === VERIFIED_NUMBER_KEY) {
        return { kind: 'verified_elsewhere' };
      }
      throw error;
    }
  }
}
