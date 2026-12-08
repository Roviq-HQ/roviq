import { Inject, Injectable, Scope } from '@nestjs/common';
import type { InstituteContext } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  membershipsLive,
  staffProfilesLive,
  tenantUserProfilesLive,
  withTenant,
} from '@roviq/database';
import DataLoader from 'dataloader';
import { and, eq, inArray } from 'drizzle-orm';
import type { ClassTeacherModel } from './models/class-teacher.model.ts';

/** Class teachers' names by membership id, staff members only: one query per batch, under the caller's own tenant. */
@Injectable({ scope: Scope.REQUEST })
export class ClassTeacherLoaders {
  private loader: DataLoader<string, ClassTeacherModel | null> | null = null;

  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  byMembershipId(ctx: InstituteContext): DataLoader<string, ClassTeacherModel | null> {
    this.loader ??= new DataLoader<string, ClassTeacherModel | null>(
      async (membershipIds) => {
        const rows = await withTenant(this.db, ctx, (tx) =>
          tx
            .select({
              membershipId: membershipsLive.id,
              firstName: tenantUserProfilesLive.firstName,
              lastName: tenantUserProfilesLive.lastName,
            })
            .from(membershipsLive)
            .innerJoin(staffProfilesLive, eq(staffProfilesLive.membershipId, membershipsLive.id))
            .innerJoin(
              tenantUserProfilesLive,
              and(
                eq(tenantUserProfilesLive.userId, membershipsLive.userId),
                eq(tenantUserProfilesLive.tenantId, membershipsLive.tenantId),
              ),
            )
            .where(inArray(membershipsLive.id, [...new Set(membershipIds)])),
        );
        const byId = new Map(rows.map((row) => [row.membershipId, row]));
        return membershipIds.map((id) => byId.get(id) ?? null);
      },
      // The same request reads the section again after a mutation changed its class teacher.
      { cache: false },
    );
    return this.loader;
  }
}
