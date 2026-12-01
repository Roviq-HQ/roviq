import { createMongoAbility } from '@casl/ability';
import { Inject, Injectable } from '@nestjs/common';
import type { AppAbility } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutesLive,
  messagingSendersLive,
  messagingSenderUsageAlerts,
  mkAdminCtx,
  notificationDeliveries,
  platformMembershipsLive,
  rolesLive,
  usersLive,
  withAdmin,
} from '@roviq/database';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import { reachedLevels } from '../delivery/whatsapp/usage-levels';
import { SenderUsageRepository } from './sender-usage.repository';
import type { ClaimedUsageLevel, Recipient, SenderUsageDetails, SenderUsageQuery } from './types';

const ORIGIN = 'repository:sender-usage';

@Injectable()
export class SenderUsageDrizzleRepository extends SenderUsageRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async claimReachedLevels(query: SenderUsageQuery): Promise<ClaimedUsageLevel[]> {
    const { senderId, tenantId, since, day } = query;
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [sender] = await tx
        .select({
          scope: messagingSendersLive.scope,
          dailyCap: messagingSendersLive.dailyCap,
          instituteDailyCap: messagingSendersLive.instituteDailyCap,
        })
        .from(messagingSendersLive)
        .where(eq(messagingSendersLive.id, senderId))
        .limit(1);
      if (!sender) return [];

      const d = notificationDeliveries;
      const [sent] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          forTenant: sql<number>`count(*) FILTER (WHERE ${d.tenantId} = ${tenantId})::int`,
        })
        .from(d)
        .where(and(eq(d.senderId, senderId), eq(d.status, 'SENT'), gte(d.createdAt, since)));
      if (!sent) return [];

      const limits = [
        { instituteId: null as string | null, sent: sent.total, cap: sender.dailyCap },
      ];
      if (sender.scope === 'platform' && tenantId !== null && sender.instituteDailyCap !== null) {
        limits.push({
          instituteId: tenantId,
          sent: sent.forTenant,
          cap: sender.instituteDailyCap,
        });
      }

      const claimed: ClaimedUsageLevel[] = [];
      for (const limit of limits) {
        const levels = reachedLevels(limit.sent, limit.cap);
        const highest = levels.at(-1);
        if (highest === undefined) continue;
        // Lowest first in every caller, so two that record at once cannot deadlock. The unique
        // key waits for the other one and then skips what it recorded.
        const recorded = await tx
          .insert(messagingSenderUsageAlerts)
          .values(
            levels.map((threshold) => ({
              senderId,
              instituteId: limit.instituteId,
              day,
              threshold,
            })),
          )
          .onConflictDoNothing()
          .returning({ threshold: messagingSenderUsageAlerts.threshold });
        if (recorded.some((row) => row.threshold === highest)) {
          claimed.push({ ...limit, threshold: highest });
        }
      }
      return claimed;
    });
  }

  async findManagers(): Promise<Recipient[]> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .select({ userId: platformMembershipsLive.userId, abilities: rolesLive.abilities })
        .from(platformMembershipsLive)
        .innerJoin(rolesLive, eq(rolesLive.id, platformMembershipsLive.roleId))
        .innerJoin(usersLive, eq(usersLive.id, platformMembershipsLive.userId))
        .where(
          and(
            eq(platformMembershipsLive.isActive, true),
            eq(rolesLive.scope, 'platform'),
            eq(usersLive.status, 'ACTIVE'),
          ),
        )
        .orderBy(asc(platformMembershipsLive.createdAt), asc(platformMembershipsLive.id));
      return rows
        .filter(({ abilities }) =>
          createMongoAbility<AppAbility>(abilities ?? []).can('manage', 'MessagingSender'),
        )
        .map(({ userId }) => ({ userId, membershipId: null }));
    });
  }

  async findDetails(
    senderId: string,
    instituteId: string | null,
  ): Promise<SenderUsageDetails | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [sender] = await tx
        .select({
          displayNumber: messagingSendersLive.displayNumber,
          scope: messagingSendersLive.scope,
          owner: institutesLive.name,
        })
        .from(messagingSendersLive)
        .leftJoin(institutesLive, eq(institutesLive.id, messagingSendersLive.tenantId))
        .where(eq(messagingSendersLive.id, senderId))
        .limit(1);
      if (!sender || (sender.scope === 'institute' && sender.owner === null)) return null;
      if (instituteId === null) {
        return { displayNumber: sender.displayNumber, owner: sender.owner, shareOf: null };
      }
      const [institute] = await tx
        .select({ name: institutesLive.name })
        .from(institutesLive)
        .where(eq(institutesLive.id, instituteId))
        .limit(1);
      return institute
        ? { displayNumber: sender.displayNumber, owner: sender.owner, shareOf: institute.name }
        : null;
    });
  }
}
