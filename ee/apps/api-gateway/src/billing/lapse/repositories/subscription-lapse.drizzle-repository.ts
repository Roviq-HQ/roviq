import { Inject, Injectable } from '@nestjs/common';
import type { SubscriptionStatus } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutesLive,
  mkAdminCtx,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { subscriptions } from '@roviq/ee-database';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import {
  type GraceCursor,
  type LapseSubscription,
  SubscriptionLapseRepository,
} from './subscription-lapse.repository';

const ORIGIN = 'repository:subscription-lapse';

const LAPSE_COLUMNS = {
  id: subscriptions.id,
  tenantId: subscriptions.tenantId,
  resellerId: subscriptions.resellerId,
  status: subscriptions.status,
  endedAt: subscriptions.endedAt,
};

/** A cancel asked for at period end leaves the subscription live with `cancelled_at` set. */
const LIVE_STATUSES = ['TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE'] as const;

@Injectable()
export class SubscriptionLapseDrizzleRepository extends SubscriptionLapseRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findSubscription(id: string): Promise<LapseSubscription | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select(LAPSE_COLUMNS)
        .from(subscriptions)
        .where(eq(subscriptions.id, id));
      return row ?? null;
    });
  }

  async changeStatus(
    id: string,
    from: SubscriptionStatus,
    to: SubscriptionStatus,
  ): Promise<LapseSubscription | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .update(subscriptions)
        .set({ status: to, updatedAt: new Date(), updatedBy: SYSTEM_USER_ID })
        .where(and(eq(subscriptions.id, id), eq(subscriptions.status, from)))
        .returning(LAPSE_COLUMNS);
      return row ?? null;
    });
  }

  async hasSubscriptionIn(
    tenantId: string,
    statuses: readonly SubscriptionStatus[],
  ): Promise<boolean> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, tenantId), inArray(subscriptions.status, statuses)))
        .limit(1);
      return row !== undefined;
    });
  }

  async endScheduledCancellations(now: Date): Promise<LapseSubscription[]> {
    const periodEnd = sql<Date>`coalesce(${subscriptions.currentPeriodEnd}, ${subscriptions.trialEndsAt}, ${subscriptions.cancelledAt})`;
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) =>
      tx
        .update(subscriptions)
        .set({
          status: 'CANCELLED',
          endedAt: periodEnd,
          updatedAt: now,
          updatedBy: SYSTEM_USER_ID,
        })
        .where(
          and(
            inArray(subscriptions.status, LIVE_STATUSES),
            isNotNull(subscriptions.cancelledAt),
            lte(periodEnd, now),
          ),
        )
        .returning(LAPSE_COLUMNS),
    );
  }

  async findGraceEnded(
    graceEndedBy: Date,
    limit: number,
    after: GraceCursor | null,
  ): Promise<LapseSubscription[]> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) =>
      tx
        .select(LAPSE_COLUMNS)
        .from(subscriptions)
        .where(
          and(
            isNull(subscriptions.graceHandledAt),
            isNotNull(subscriptions.endedAt),
            lte(subscriptions.endedAt, graceEndedBy),
            after
              ? or(
                  gt(subscriptions.endedAt, after.endedAt),
                  and(eq(subscriptions.endedAt, after.endedAt), gt(subscriptions.id, after.id)),
                )
              : undefined,
          ),
        )
        .orderBy(asc(subscriptions.endedAt), asc(subscriptions.id))
        .limit(limit),
    );
  }

  async hasEndAfter(tenantId: string, after: Date): Promise<boolean> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, tenantId), gt(subscriptions.endedAt, after)))
        .limit(1);
      return row !== undefined;
    });
  }

  async findBillingSuspendedCovered(statuses: readonly SubscriptionStatus[]): Promise<string[]> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .selectDistinct({ id: institutesLive.id })
        .from(institutesLive)
        .innerJoin(subscriptions, eq(subscriptions.tenantId, institutesLive.id))
        .where(
          and(
            eq(institutesLive.status, 'SUSPENDED'),
            eq(institutesLive.suspensionSource, 'BILLING'),
            inArray(subscriptions.status, statuses),
          ),
        );
      return rows.map((r) => r.id);
    });
  }

  async markGraceHandled(id: string, at: Date): Promise<void> {
    await withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      await tx
        .update(subscriptions)
        .set({ graceHandledAt: at, updatedAt: at, updatedBy: SYSTEM_USER_ID })
        .where(and(eq(subscriptions.id, id), isNull(subscriptions.graceHandledAt)));
    });
  }
}
