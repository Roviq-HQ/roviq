import {
  institutes,
  resellers,
  roviqAdmin,
  roviqApp,
  roviqReseller,
  trackingColumns,
} from '@roviq/database';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { subscriptionStatus } from './enums.ts';
import { plans } from './plans.ts';

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid().default(sql`uuidv7()`).primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => institutes.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    resellerId: uuid('reseller_id')
      .notNull()
      .references(() => resellers.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    status: subscriptionStatus().default('ACTIVE').notNull(),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    /**
     * When the subscription stopped covering the institute: set with CANCELLED or EXPIRED only.
     * A trigger fills it with now() when a write leaves it out; a cancel at period end sets the
     * period end.
     */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** When billing acted on the end of the grace that follows `ended_at`; acted on once only. */
    graceHandledAt: timestamp('grace_handled_at', { withTimezone: true }),
    /** When billing warned the institute that this grace is about to end; warned once only. */
    graceWarnedAt: timestamp('grace_warned_at', { withTimezone: true }),
    /**
     * Since when the subscription has been PAST_DUE. A trigger sets it when the status becomes
     * PAST_DUE and clears it when the status leaves it, on every write path.
     */
    pastDueSince: timestamp('past_due_since', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    pauseReason: text('pause_reason'),
    gatewaySubscriptionId: varchar('gateway_subscription_id', { length: 255 }),
    gatewayProvider: varchar('gateway_provider', { length: 50 }),
    metadata: jsonb(),
    ...trackingColumns,
  },
  (table) => [
    // The target of every same-institute foreign key to this table.
    uniqueIndex('subscriptions_id_tenant_key').on(table.id, table.tenantId),
    index('subscriptions_tenant_id_idx').on(table.tenantId),
    index('subscriptions_plan_id_idx').on(table.planId),
    index('idx_subscriptions_reseller').on(table.resellerId, table.status),
    // One live subscription per institute.
    uniqueIndex('uq_sub_active_tenant')
      .on(table.tenantId)
      .where(sql`${table.status} IN ('TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE')`),
    index('subscriptions_status_idx').on(table.status),
    // The daily lapse sweep: ended subscriptions whose grace billing has not handled yet.
    index('subscriptions_grace_pending_idx')
      .on(table.endedAt)
      .where(sql`${table.graceHandledAt} IS NULL AND ${table.endedAt} IS NOT NULL`),
    check(
      'subscriptions_ended_valid',
      sql`(${table.endedAt} IS NOT NULL) = (${table.status} IN ('CANCELLED', 'EXPIRED'))
      AND (${table.graceHandledAt} IS NULL OR ${table.endedAt} IS NOT NULL)`,
    ),
    check(
      'subscriptions_past_due_since_valid',
      sql`(${table.pastDueSince} IS NOT NULL) = (${table.status} = 'PAST_DUE')`,
    ),
    // App: read own institute's subscriptions
    pgPolicy('sub_app_read', {
      for: 'select',
      to: roviqApp,
      using: sql`tenant_id = current_setting('app.current_tenant_id', true)::uuid`,
    }),
    // Reseller: full CRUD on their subscriptions
    pgPolicy('sub_reseller_all', {
      for: 'all',
      to: roviqReseller,
      using: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
      withCheck: sql`reseller_id = current_setting('app.current_reseller_id', true)::uuid`,
    }),
    // Admin: break-glass full access
    pgPolicy('sub_admin_all', {
      for: 'all',
      to: roviqAdmin,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ],
);
