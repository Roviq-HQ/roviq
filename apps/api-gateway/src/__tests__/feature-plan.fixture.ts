import { randomUUID } from 'node:crypto';
import type { FeatureKey } from '@roviq/common-types';
import { type DrizzleDB, institutes, mkAdminCtx, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import { plans, subscriptions } from '@roviq/ee-database';
import { eq } from 'drizzle-orm';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

export interface FeaturePlan {
  planId: string;
  subscriptionId: string;
  resellerId: string;
}

/**
 * Puts the institute on a new active plan of its own reseller that includes `features`, the way
 * a paid feature reaches an institute. A spec that calls a gated operation needs this while EE
 * is on; no guard or service has a way around it.
 */
export async function subscribeToPlanWith(
  db: DrizzleDB,
  tenantId: string,
  features: readonly FeatureKey[],
): Promise<FeaturePlan> {
  return withAdmin(db, mkAdminCtx('test:feature-plan'), async (tx) => {
    const [institute] = await tx
      .select({ resellerId: institutes.resellerId })
      .from(institutes)
      .where(eq(institutes.id, tenantId));
    const suffix = randomUUID().slice(0, 8).toUpperCase();
    const [plan] = await tx
      .insert(plans)
      .values({
        resellerId: institute.resellerId,
        name: { en: `Feature plan ${suffix}` },
        code: `FEATURES-${suffix}`,
        interval: 'MONTHLY',
        amount: 0n,
        entitlements: {
          maxStudents: null,
          maxStaff: null,
          maxStorageMb: null,
          auditLogRetentionDays: 90,
          features: [...features],
        },
        ...BY,
      })
      .returning({ id: plans.id });
    const now = new Date();
    const [subscription] = await tx
      .insert(subscriptions)
      .values({
        tenantId,
        planId: plan.id,
        resellerId: institute.resellerId,
        status: 'ACTIVE',
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
        ...BY,
      })
      .returning({ id: subscriptions.id });
    return { planId: plan.id, subscriptionId: subscription.id, resellerId: institute.resellerId };
  });
}

/** Deletes what `subscribeToPlanWith` made. */
export async function removeFeaturePlan(db: DrizzleDB, plan: FeaturePlan): Promise<void> {
  await withAdmin(db, mkAdminCtx('test:feature-plan'), async (tx) => {
    await tx.delete(subscriptions).where(eq(subscriptions.id, plan.subscriptionId));
    await tx.delete(plans).where(eq(plans.id, plan.planId));
  });
}
