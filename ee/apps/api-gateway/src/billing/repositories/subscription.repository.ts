import { Inject, Injectable } from '@nestjs/common';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutes,
  institutesLive,
  mkResellerCtx,
  namedColumns,
  withReseller,
} from '@roviq/database';
import { plans, subscriptions } from '@roviq/ee-database';
import { getRequestContext } from '@roviq/request-context';
import { and, count, desc, eq, inArray, isNotNull, type SQL, sql } from 'drizzle-orm';
import { olderThanRow } from './older-than-row.ts';
import {
  lockAssignablePlan,
  mayChangePlan,
  PLAN_COLUMNS,
  PREVIOUS_PLANS,
  usedPlan,
} from './plan-usage.ts';

type SubscriptionRow = typeof subscriptions.$inferSelect;
type PlanRow = typeof plans.$inferSelect;

const SUBSCRIPTION_COLUMNS = namedColumns(subscriptions, [
  'id',
  'tenantId',
  'planId',
  'resellerId',
  'status',
  'currentPeriodStart',
  'currentPeriodEnd',
  'trialEndsAt',
  'cancelledAt',
  'cancelReason',
  'endedAt',
  'graceHandledAt',
  'graceWarnedAt',
  'pastDueSince',
  'pausedAt',
  'pauseReason',
  'gatewaySubscriptionId',
  'gatewayProvider',
  'metadata',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
] as const);

/** Why a plan could not be taken by a subscription, decided under the plan's lock. */
export type PlanRefusal = 'plan_not_found' | 'plan_not_active';

export type CreateSubscriptionResult =
  | { kind: 'ok'; subscription: SubscriptionRow & { plan: PlanRow } }
  | { kind: PlanRefusal };

export type ChangePlanResult =
  | { kind: 'ok'; subscription: SubscriptionRow }
  | { kind: PlanRefusal | 'subscription_changed' | 'subscription_terminal' };

export interface PlanSubscriberCounts {
  /** Every subscription that is, or was, on the plan. */
  total: number;
  /** Subscriptions on the plan that have not ended. */
  active: number;
}

@Injectable()
export class SubscriptionRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  private get userId(): string {
    return getRequestContext().userId;
  }

  /** Find active/trialing/paused/past_due subscription for a tenant. Returns null if none. */
  async findActiveByTenant(resellerId: string, tenantId: string) {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [sub] = await tx
          .select({ subscription: subscriptions, plan: plans })
          .from(subscriptions)
          .innerJoin(plans, eq(subscriptions.planId, plans.id)) // allow-base-read: billing records keep their plan after it is deleted
          .where(
            and(
              eq(subscriptions.tenantId, tenantId),
              sql`${subscriptions.status} NOT IN ('CANCELLED', 'EXPIRED')`,
            ),
          )
          .orderBy(desc(subscriptions.createdAt))
          .limit(1);
        if (!sub) return null;
        return { ...sub.subscription, plan: sub.plan };
      },
    );
  }

  /** Whether the institute is a live institute of this reseller, read as the reseller. */
  async ownsInstitute(resellerId: string, tenantId: string): Promise<boolean> {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [institute] = await tx
          .select({ id: institutesLive.id })
          .from(institutesLive)
          .where(and(eq(institutesLive.id, tenantId), eq(institutesLive.resellerId, resellerId)))
          .limit(1);
        return institute !== undefined;
      },
    );
  }

  /** The reseller's institute is a test institute (`is_demo`), which is never billed. */
  async isTestInstitute(resellerId: string, tenantId: string): Promise<boolean> {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [institute] = await tx
          .select({ isDemo: institutesLive.isDemo })
          .from(institutesLive)
          .where(and(eq(institutesLive.id, tenantId), eq(institutesLive.resellerId, resellerId)))
          .limit(1);
        return institute?.isDemo === true;
      },
    );
  }

  /**
   * Whether any subscription of the institute, of any status, that is or was on the plan had a
   * trial. Subscriptions are never soft-deleted, so every one counts.
   */
  async hadTrialOnPlan(resellerId: string, tenantId: string, planId: string): Promise<boolean> {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [earlier] = await tx
          .select({ id: subscriptions.id })
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.tenantId, tenantId),
              usedPlan(planId),
              isNotNull(subscriptions.trialEndsAt),
            ),
          )
          .limit(1);
        return earlier !== undefined;
      },
    );
  }

  async findById(resellerId: string, id: string) {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [sub] = await tx
          .select({ subscription: subscriptions, plan: plans })
          .from(subscriptions)
          .innerJoin(plans, eq(subscriptions.planId, plans.id)) // allow-base-read: billing records keep their plan after it is deleted
          .where(eq(subscriptions.id, id))
          .limit(1);
        if (!sub) return null;
        return { ...sub.subscription, plan: sub.plan };
      },
    );
  }

  async findByResellerId(
    resellerId: string,
    params: { status?: string; first: number; after?: string },
  ) {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const conditions: SQL[] = [];
        if (params.status) {
          conditions.push(
            eq(
              subscriptions.status,
              params.status as (typeof subscriptions.$inferSelect)['status'],
            ),
          );
        }

        if (params.after) conditions.push(await olderThanRow(tx, subscriptions, params.after));

        const where = conditions.length > 0 ? and(...conditions) : undefined;

        const [items, [{ total }]] = await Promise.all([
          tx
            .select({
              subscription: subscriptions,
              plan: plans,
              institute: { id: institutes.id, name: institutes.name },
            })
            .from(subscriptions)
            .innerJoin(plans, eq(subscriptions.planId, plans.id)) // allow-base-read: billing records keep their plan after it is deleted
            .innerJoin(institutes, eq(subscriptions.tenantId, institutes.id)) // allow-base-read: history rows keep the institute name after it is deleted
            .where(where)
            .orderBy(desc(subscriptions.createdAt), desc(subscriptions.id))
            .limit(params.first),
          tx.select({ total: count() }).from(subscriptions).where(where),
        ]);

        return {
          items: items.map((row) => ({
            ...row.subscription,
            plan: row.plan,
            institute: row.institute,
          })),
          totalCount: total,
        };
      },
    );
  }

  async create(
    resellerId: string,
    data: typeof subscriptions.$inferInsert,
  ): Promise<CreateSubscriptionResult> {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const refusal = await planRefusal(tx, data.planId);
        if (refusal) return { kind: refusal };
        const [sub] = await tx.insert(subscriptions).values(data).returning(SUBSCRIPTION_COLUMNS);
        const [plan] = await tx
          .select(PLAN_COLUMNS)
          .from(plans) // allow-base-read: the plan was just locked as a live one
          .where(eq(plans.id, sub.planId))
          .limit(1);
        return { kind: 'ok', subscription: { ...sub, plan } };
      },
    );
  }

  /**
   * Moves a subscription to another plan and keeps the one it leaves among its previous plans.
   * `fromPlanId` is the plan the proration was computed for.
   */
  async changePlan(
    resellerId: string,
    id: string,
    change: { fromPlanId: string; toPlanId: string; lastPlanChange: Record<string, unknown> },
  ): Promise<ChangePlanResult> {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [current] = await tx
          .select({
            planId: subscriptions.planId,
            status: subscriptions.status,
            metadata: subscriptions.metadata,
          })
          .from(subscriptions)
          .where(eq(subscriptions.id, id))
          .for('update');
        if (current && !mayChangePlan(current.status)) return { kind: 'subscription_terminal' };
        if (current?.planId !== change.fromPlanId) return { kind: 'subscription_changed' };
        const refusal = await planRefusal(tx, change.toPlanId);
        if (refusal) return { kind: refusal };

        const metadata = (current.metadata ?? {}) as Record<string, unknown>;
        const previous = (metadata[PREVIOUS_PLANS] ?? []) as string[];
        const [subscription] = await tx
          .update(subscriptions)
          .set({
            planId: change.toPlanId,
            metadata: {
              ...metadata,
              lastPlanChange: change.lastPlanChange,
              [PREVIOUS_PLANS]: [...new Set([...previous, change.fromPlanId])],
            },
            updatedAt: new Date(),
            updatedBy: this.userId,
          })
          .where(eq(subscriptions.id, id))
          .returning(SUBSCRIPTION_COLUMNS);
        return { kind: 'ok', subscription };
      },
    );
  }

  /** Subscriptions per plan of the reseller (for DataLoader); another reseller's plan has none. */
  async countByPlanIds(
    resellerId: string,
    planIds: string[],
  ): Promise<Map<string, PlanSubscriberCounts>> {
    const ctx = mkResellerCtx(resellerId, 'repository:subscription');
    const rows = await withReseller(this.db, ctx, (tx) =>
      tx
        .select({
          planId: plans.id,
          total: count(),
          active: sql<number>`count(*) filter (
            where ${subscriptions.planId} = ${plans.id}
              and ${subscriptions.status} in ('TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE')
          )`.mapWith(Number),
        })
        .from(plans) // allow-base-read: deleted plans are counted for the trash view
        .innerJoin(subscriptions, usedPlan(plans.id))
        .where(inArray(plans.id, planIds))
        .groupBy(plans.id),
    );

    return new Map(rows.map(({ planId, ...counts }) => [planId, counts]));
  }

  async update(resellerId: string, id: string, data: Partial<typeof subscriptions.$inferInsert>) {
    return withReseller(
      this.db,
      mkResellerCtx(resellerId, 'repository:subscription'),
      async (tx) => {
        const [sub] = await tx
          .update(subscriptions)
          .set({ ...data, updatedAt: new Date(), updatedBy: this.userId })
          .where(eq(subscriptions.id, id))
          .returning();
        return sub;
      },
    );
  }
}

async function planRefusal(tx: DrizzleDB, planId: string): Promise<PlanRefusal | null> {
  const plan = await lockAssignablePlan(tx, planId);
  if (!plan) return 'plan_not_found';
  return plan.status === 'ACTIVE' ? null : 'plan_not_active';
}
