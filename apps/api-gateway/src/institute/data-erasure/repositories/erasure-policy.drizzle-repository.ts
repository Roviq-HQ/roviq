import { Inject, Injectable } from '@nestjs/common';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  type ErasurePolicy,
  type ErasureRows,
  type InstituteContext,
  readErasurePolicy,
} from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  instituteConfigs,
  instituteConfigsLive,
  withTenant,
} from '@roviq/database';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { loadMembers } from '../../privacy/repositories/person-names.ts';
import { ErasurePolicyRepository } from './erasure-policy.repository.ts';
import { coversEveryRequest } from './erasure-scope.ts';
import type { ErasurePolicyRecord, ErasurePolicySaveResult } from './types.ts';

async function read(tx: DrizzleDB, tenantId: string): Promise<ErasurePolicy | null> {
  const [config] = await tx
    .select({ erasurePolicy: instituteConfigsLive.erasurePolicy })
    .from(instituteConfigsLive)
    .where(eq(instituteConfigsLive.tenantId, tenantId));
  return readErasurePolicy(config?.erasurePolicy);
}

async function withSaver(tx: DrizzleDB, policy: ErasurePolicy): Promise<ErasurePolicyRecord> {
  const members = await loadMembers(tx, [policy.savedByMembershipId]);
  return { policy, savedBy: members.get(policy.savedByMembershipId) ?? null };
}

@Injectable()
export class ErasurePolicyDrizzleRepository extends ErasurePolicyRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  find({ user, ability }: InstituteReadAccess): Promise<ErasurePolicyRecord | null> {
    return withTenant(this.db, user, async (tx) => {
      const policy = await read(tx, user.tenantId);
      if (!policy) return null;
      return coversEveryRequest(ability, 'read')
        ? withSaver(tx, policy)
        : { policy, savedBy: null };
    });
  }

  isSet(ctx: InstituteContext): Promise<boolean> {
    return withTenant(this.db, ctx, async (tx) => (await read(tx, ctx.tenantId)) !== null);
  }

  save(
    ctx: InstituteContext,
    rows: ErasureRows,
    expectedVersion: number,
  ): Promise<ErasurePolicySaveResult> {
    const { tenantId, userId, membershipId } = ctx;
    return withTenant(this.db, ctx, async (tx): Promise<ErasurePolicySaveResult> => {
      await tx
        .insert(instituteConfigs)
        .values({ tenantId, createdBy: userId, updatedBy: userId })
        .onConflictDoNothing({
          target: instituteConfigs.tenantId,
          // The unique index is partial; ON CONFLICT matches it only with the same predicate.
          where: sql`${instituteConfigs.deletedAt} IS NULL`,
        });
      const live = and(eq(instituteConfigs.tenantId, tenantId), isNull(instituteConfigs.deletedAt));
      const [config] = await tx
        .select({ erasurePolicy: instituteConfigs.erasurePolicy })
        .from(instituteConfigs) // allow-base-read: the row is locked; the filter is the view's
        .where(live)
        .for('update');
      const version = readErasurePolicy(config?.erasurePolicy)?.version ?? 0;
      if (version !== expectedVersion) return { kind: 'changed' };
      const policy: ErasurePolicy = {
        version: version + 1,
        rows,
        savedAt: new Date().toISOString(),
        savedByMembershipId: membershipId,
      };
      await tx
        .update(instituteConfigs)
        .set({ erasurePolicy: policy, updatedBy: userId })
        .where(live);
      return { kind: 'saved', record: await withSaver(tx, policy) };
    });
  }
}
