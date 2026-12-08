import { Inject, Injectable } from '@nestjs/common';
import type { GrievanceContact, InstituteContext } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  instituteConfigs,
  instituteConfigsLive,
  withTenant,
} from '@roviq/database';
import { eq, sql } from 'drizzle-orm';
import { PrivacyContactRepository } from './privacy-contact.repository.ts';

@Injectable()
export class PrivacyContactDrizzleRepository extends PrivacyContactRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async find(ctx: InstituteContext): Promise<GrievanceContact | null> {
    const [row] = await withTenant(this.db, ctx, (tx) =>
      tx
        .select({ contact: instituteConfigsLive.grievanceContact })
        .from(instituteConfigsLive)
        .where(eq(instituteConfigsLive.tenantId, ctx.tenantId)),
    );
    return row?.contact ?? null;
  }

  async save(ctx: InstituteContext, contact: GrievanceContact): Promise<GrievanceContact> {
    const fields = { grievanceContact: contact, updatedBy: ctx.userId };
    await withTenant(this.db, ctx, (tx) =>
      tx
        .insert(instituteConfigs)
        .values({ tenantId: ctx.tenantId, ...fields, createdBy: ctx.userId })
        .onConflictDoUpdate({
          target: instituteConfigs.tenantId,
          // The unique index is partial; ON CONFLICT matches it only with the same predicate.
          targetWhere: sql`${instituteConfigs.deletedAt} IS NULL`,
          set: fields,
        }),
    );
    return contact;
  }
}
