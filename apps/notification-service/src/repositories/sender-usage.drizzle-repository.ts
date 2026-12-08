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
import { and, asc, count, eq, gte, inArray, isNull, max, sql } from 'drizzle-orm';
import { effectiveDailyCap } from '../delivery/whatsapp/effective-cap.ts';
import { HIGHEST_LEVEL, levelsUpTo, reachedLevels } from '../delivery/whatsapp/usage-levels.ts';
import { SenderUsageRepository } from './sender-usage.repository.ts';
import type {
  ReachedUsageLevel,
  Recipient,
  SenderUsageDetails,
  SenderUsageQuery,
  UsageLevelRef,
} from './types.ts';

const ORIGIN = 'repository:sender-usage';
/** The check is a side read: it gives up rather than hold a connection. */
export const USAGE_STATEMENT_TIMEOUT_MS = 1_500;

@Injectable()
export class SenderUsageDrizzleRepository extends SenderUsageRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findNewlyReached(query: SenderUsageQuery): Promise<ReachedUsageLevel[]> {
    const { senderId, since, day } = query;
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL statement_timeout = ${USAGE_STATEMENT_TIMEOUT_MS}`));
      const [sender] = await tx
        .select({
          scope: messagingSendersLive.scope,
          dailyCap: messagingSendersLive.dailyCap,
          providerDailyLimit: messagingSendersLive.providerDailyLimit,
          instituteDailyCap: messagingSendersLive.instituteDailyCap,
        })
        .from(messagingSendersLive)
        .where(eq(messagingSendersLive.id, senderId))
        .limit(1);
      if (!sender) return [];

      const a = messagingSenderUsageAlerts;
      const recordedRows = await tx
        .select({ instituteId: a.instituteId, highest: max(a.threshold) })
        .from(a)
        .where(and(eq(a.senderId, senderId), eq(a.day, day)))
        .groupBy(a.instituteId);
      const recorded = new Map(recordedRows.map((row) => [row.instituteId, row.highest ?? 0]));
      /** A limit reported in full needs no counting until the next day. */
      const isOpen = (instituteId: string | null) =>
        (recorded.get(instituteId) ?? 0) < HIGHEST_LEVEL;

      const d = notificationDeliveries;
      const sentInWindow = and(
        eq(d.senderId, senderId),
        eq(d.status, 'SENT'),
        gte(d.createdAt, since),
      );
      const reached: ReachedUsageLevel[] = [];
      const add = (instituteId: string | null, sent: number, cap: number) => {
        const threshold = reachedLevels(sent, cap).at(-1);
        if (threshold !== undefined && threshold > (recorded.get(instituteId) ?? 0)) {
          reached.push({ instituteId, threshold, sent, cap });
        }
      };

      if (isOpen(null)) {
        const [row] = await tx.select({ sent: count() }).from(d).where(sentInWindow);
        add(null, row?.sent ?? 0, effectiveDailyCap(sender));
      }
      const share = sender.scope === 'platform' ? sender.instituteDailyCap : null;
      const instituteIds = share === null ? [] : query.instituteIds.filter(isOpen);
      if (share !== null && instituteIds.length > 0) {
        const rows = await tx
          .select({ instituteId: d.tenantId, sent: count() })
          .from(d)
          .where(and(sentInWindow, inArray(d.tenantId, instituteIds)))
          .groupBy(d.tenantId);
        for (const row of rows) add(row.instituteId, row.sent, share);
      }
      return reached;
    });
  }

  async recordLevel(level: UsageLevelRef): Promise<boolean> {
    const { senderId, instituteId, day, threshold } = level;
    const a = messagingSenderUsageAlerts;
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      // Lowest first in every caller, so two that record at once cannot deadlock.
      await tx
        .insert(a)
        .values(
          levelsUpTo(threshold).map((covered) => ({
            senderId,
            instituteId,
            day,
            threshold: covered,
          })),
        )
        .onConflictDoNothing();
      const [row] = await tx
        .select({ highest: max(a.threshold) })
        .from(a)
        .where(
          and(
            eq(a.senderId, senderId),
            eq(a.day, day),
            instituteId === null ? isNull(a.instituteId) : eq(a.instituteId, instituteId),
          ),
        );
      return (row?.highest ?? 0) <= threshold;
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
