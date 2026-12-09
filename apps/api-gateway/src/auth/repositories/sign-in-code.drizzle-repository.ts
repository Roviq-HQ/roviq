import { Inject, Injectable } from '@nestjs/common';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutesLive,
  membershipsLive,
  mkAdminCtx,
  phoneNumbersLive,
  rolesLive,
  userProfilesLive,
  usersLive,
  withAdmin,
} from '@roviq/database';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import { type SignInCodeAccount, SignInCodeRepository } from './sign-in-code.repository.ts';

/** Rows read for one number: far above any real family, low enough to bound the query. */
const ROW_LIMIT = 200;

@Injectable()
export class SignInCodeDrizzleRepository extends SignInCodeRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findAccountsByPhone(
    phone: { countryCode: string; number: string },
    max: number,
  ): Promise<SignInCodeAccount[] | null> {
    const rows = await withAdmin(this.db, mkAdminCtx('repository:sign-in-code'), (tx) =>
      tx
        .select({
          userId: usersLive.id,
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

    const accounts = new Map<string, SignInCodeAccount>();
    const seen = new Set<string>();
    for (const row of rows) {
      let account = accounts.get(row.userId);
      if (!account) {
        account = {
          userId: row.userId,
          firstName: row.firstName,
          lastName: row.lastName,
          institutes: [],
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
}
