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
import { and, asc, desc, eq, or, sql } from 'drizzle-orm';
import {
  type OwnPhoneRecord,
  type SaveOwnPhoneResult,
  type SignInCodeAccountRecord,
  SignInCodeRepository,
} from './sign-in-code.repository.ts';

/** Rows read for one number: far above any real family, low enough to bound the query. */
const ROW_LIMIT = 200;
/** Numbers of one account that are tried for a code. */
const PHONES_PER_ACCOUNT = 5;
const VERIFIED_NUMBER_KEY = 'phone_numbers_country_code_number_key';

const ownPhoneColumns = {
  countryCode: phoneNumbersLive.countryCode,
  number: phoneNumbersLive.number,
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

  async findOwnPrimaryPhone(user: SignedInUser): Promise<OwnPhoneRecord | null> {
    const [row] = await withUser(this.db, user, 'PERSON_ONLY', (tx) =>
      tx
        .select(ownPhoneColumns)
        .from(phoneNumbersLive)
        .where(and(eq(phoneNumbersLive.userId, user.userId), eq(phoneNumbersLive.isPrimary, true)))
        .limit(1),
    );
    return row ?? null;
  }

  async saveOwnVerifiedPhone(
    user: SignedInUser,
    phone: { countryCode: string; number: string },
  ): Promise<SaveOwnPhoneResult> {
    const { userId } = user;
    try {
      return await withAdmin(this.db, mkAdminCtx('repository:sign-in-code'), async (tx) => {
        const [primary] = await tx
          .select({ id: phoneNumbersLive.id })
          .from(phoneNumbersLive)
          .where(and(eq(phoneNumbersLive.userId, userId), eq(phoneNumbersLive.isPrimary, true)))
          .limit(1);
        let id: string;
        if (primary) {
          // The trigger clears the flag of a changed number; it is set again below.
          await tx
            .update(phoneNumbers)
            .set({ ...phone, updatedBy: userId })
            .where(and(eq(phoneNumbers.id, primary.id), eq(phoneNumbers.userId, userId)));
          id = primary.id;
        } else {
          const [added] = await tx
            .insert(phoneNumbers)
            .values({
              userId,
              ...phone,
              isPrimary: true,
              label: 'personal',
              createdBy: userId,
              updatedBy: userId,
            })
            .returning({ id: phoneNumbers.id });
          id = added.id;
        }
        const [row] = await tx
          .update(phoneNumbers)
          .set({ isVerified: true, updatedBy: userId })
          .where(and(eq(phoneNumbers.id, id), eq(phoneNumbers.userId, userId)))
          .returning({
            countryCode: phoneNumbers.countryCode,
            number: phoneNumbers.number,
            isVerified: phoneNumbers.isVerified,
          });
        return { kind: 'saved', phone: row } as const;
      });
    } catch (error) {
      if (uniqueViolationConstraint(error) === VERIFIED_NUMBER_KEY) {
        return { kind: 'verified_elsewhere' };
      }
      throw error;
    }
  }
}
