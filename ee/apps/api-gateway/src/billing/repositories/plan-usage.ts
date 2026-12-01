import { type DrizzleDB, namedColumns } from '@roviq/database';
import { plans, subscriptions } from '@roviq/ee-database';
import { and, eq, isNull, or, type SQL, type SQLWrapper, sql } from 'drizzle-orm';

export const PLAN_COLUMNS = namedColumns(plans, [
  'id',
  'resellerId',
  'name',
  'description',
  'code',
  'status',
  'interval',
  'amount',
  'currency',
  'trialDays',
  'entitlements',
  'sortOrder',
  'isSystem',
  'createdAt',
  'createdBy',
  'updatedAt',
  'updatedBy',
  'deletedAt',
  'deletedBy',
  'version',
] as const);

/** Metadata key of a subscription: the plans it was on before its present one. */
export const PREVIOUS_PLANS = 'previousPlanIds';

/** Only a subscription in use changes its plan. */
export function mayChangePlan(status: (typeof subscriptions.$inferSelect)['status']): boolean {
  return status === 'ACTIVE' || status === 'TRIALING';
}

/** Subscriptions, of any status, that are on the plan now or were before a plan change. */
export function usedPlan(planId: string | SQLWrapper): SQL {
  const used = or(
    sql`${subscriptions.planId} = ${planId}`,
    sql`${subscriptions.metadata} -> ${sql.raw(`'${PREVIOUS_PLANS}'`)} @> to_jsonb(${planId}::text)`,
  );
  return sql`(${used})`;
}

/**
 * Locks a plan until the subscription that takes it is committed, so it cannot be archived or
 * deleted in between. Null when it is not a live plan of the reseller.
 */
export async function lockAssignablePlan(tx: DrizzleDB, planId: string) {
  const [plan] = await tx
    .select({ status: plans.status })
    .from(plans) // allow-base-read: a row lock needs the table, not the view
    .where(and(eq(plans.id, planId), isNull(plans.deletedAt)))
    .for('share');
  return plan ?? null;
}
