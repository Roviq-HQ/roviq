/**
 * The billing workflow activities against real PostgreSQL. Each test runs inside an admin
 * transaction that is rolled back at the end: the sweeping activities (renewals, grace period,
 * trials, overdue invoices, UPI expiry) match rows of every institute, and must not leave
 * changes on rows other spec files created.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { ResellerStatus } from '@roviq/common-types';
import {
  createDrizzleDb,
  type DrizzleDB,
  institutes,
  mkAdminCtx,
  mkResellerCtx,
  ROVIQ_DIRECT_RESELLER_ID,
  resellers,
  SYSTEM_USER_ID,
  withAdmin,
  withReseller,
} from '@roviq/database';
import { gatewayConfigs, invoices, payments, plans, subscriptions } from '@roviq/ee-database';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import {
  createTestInstitute,
  createTestReseller,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq, inArray } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBillingActivities } from '../workflows/billing.activities.ts';

const hasTestDb = !!process.env.DATABASE_URL_TEST;
const ORIGIN = 'test:billing-activities';
const DAY = 86_400_000;

class RolledBack extends Error {}

describe.skipIf(!hasTestDb)('Billing workflow activities (integration)', () => {
  let pool: Pool;
  let db: DrizzleDB;
  let reseller: TestReseller;
  let otherReseller: TestReseller;
  let first: TestInstitute;
  let second: TestInstitute;
  let otherInstitute: TestInstitute;
  /** Fixture rows are written by a real user, so a SYSTEM_USER_ID afterwards proves the activity. */
  let by: { createdBy: string; updatedBy: string };
  /** Stands in for the event bus; the activities emit after their transaction. */
  const events = { emit: vi.fn() };

  /** Runs `fn` in an admin transaction and rolls everything it wrote back. */
  async function rolledBack(fn: (tx: DrizzleDB) => Promise<void>): Promise<void> {
    let finished = false;
    await withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
      await fn(tx);
      finished = true;
      throw new RolledBack();
    }).catch((err: unknown) => {
      if (!(err instanceof RolledBack)) throw err;
    });
    expect(finished).toBe(true);
  }

  /** What `adminDeleteReseller` leaves behind; the cleanup acts only on a deleted reseller. */
  async function markDeleted(tx: DrizzleDB, resellerId: string) {
    await tx
      .update(resellers)
      .set({ status: ResellerStatus.DELETED, deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
      .where(eq(resellers.id, resellerId));
  }

  async function addPlan(tx: DrizzleDB, resellerId: string, deletedAt: Date | null = null) {
    const [plan] = await tx
      .insert(plans)
      .values({
        resellerId,
        name: { en: 'Activities plan' },
        code: `act-${randomUUID().slice(0, 8)}`,
        interval: 'MONTHLY',
        amount: 99_900n,
        deletedAt,
        ...by,
      })
      .returning();
    return plan;
  }

  async function addSubscription(
    tx: DrizzleDB,
    values: Pick<typeof subscriptions.$inferInsert, 'tenantId' | 'resellerId' | 'planId'> &
      Partial<typeof subscriptions.$inferInsert>,
  ) {
    const [subscription] = await tx
      .insert(subscriptions)
      .values({
        currentPeriodStart: new Date(Date.now() - 5 * DAY),
        currentPeriodEnd: new Date(Date.now() + 25 * DAY),
        ...by,
        ...values,
      })
      .returning();
    return subscription;
  }

  async function addInvoice(
    tx: DrizzleDB,
    values: Pick<
      typeof invoices.$inferInsert,
      'tenantId' | 'subscriptionId' | 'resellerId' | 'status' | 'dueAt'
    > &
      Partial<typeof invoices.$inferInsert>,
  ) {
    const [invoice] = await tx
      .insert(invoices)
      .values({
        invoiceNumber: `INV-${randomUUID().slice(0, 12)}`,
        subtotalAmount: 99_900n,
        taxAmount: 17_982n,
        totalAmount: 117_882n,
        paidAmount: 0n,
        issuedAt: new Date(),
        ...by,
        ...values,
      })
      .returning();
    return invoice;
  }

  /** A UPI proof that paid the whole invoice and whose verification deadline has passed. */
  async function addExpiredUpiPayment(tx: DrizzleDB, invoiceId: string, tenantId: string) {
    await tx.insert(payments).values({
      invoiceId,
      tenantId,
      resellerId: reseller.resellerId,
      status: 'SUCCEEDED',
      method: 'UPI_P2P',
      amountPaise: 117_882n,
      utrNumber: `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-12),
      verificationStatus: 'PENDING_VERIFICATION',
      verificationDeadline: new Date(Date.now() - 60_000),
      paidAt: new Date(),
      ...by,
    });
  }

  async function addGatewayConfig(tx: DrizzleDB, resellerId: string) {
    const [config] = await tx
      .insert(gatewayConfigs)
      .values({
        resellerId,
        provider: 'RAZORPAY',
        displayName: 'Razorpay',
        credentials: { RAZORPAY_KEY_ID: 'never-used' },
        ...by,
      })
      .returning();
    return config;
  }

  beforeAll(async () => {
    assert(process.env.DATABASE_URL_TEST);
    pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 5 });
    db = createDrizzleDb(pool);
    reseller = await createTestReseller(db);
    otherReseller = await createTestReseller(db);
    first = await createTestInstitute(db, { resellerId: reseller.resellerId });
    second = await createTestInstitute(db, { resellerId: reseller.resellerId });
    otherInstitute = await createTestInstitute(db, { resellerId: otherReseller.resellerId });
    by = { createdBy: reseller.userId, updatedBy: reseller.userId };
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(() => {
    events.emit.mockClear();
  });

  describe('cleanupResellerDeletion', () => {
    it('should move every subscription to the built-in reseller and deactivate plans and gateway configs', async () => {
      await rolledBack(async (tx) => {
        await markDeleted(tx, reseller.resellerId);
        const plan = await addPlan(tx, reseller.resellerId);
        const deletedPlan = await addPlan(tx, reseller.resellerId, new Date());
        const config = await addGatewayConfig(tx, reseller.resellerId);
        const active = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          gatewaySubscriptionId: `sub_${randomUUID()}`,
          gatewayProvider: 'RAZORPAY',
        });
        const cancelled = await addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'CANCELLED',
          cancelledAt: new Date(),
          gatewaySubscriptionId: `sub_${randomUUID()}`,
          gatewayProvider: 'CASHFREE',
        });
        const invoice = await addInvoice(tx, {
          tenantId: first.tenantId,
          subscriptionId: active.id,
          resellerId: reseller.resellerId,
          status: 'PAID',
          dueAt: new Date(Date.now() + 15 * DAY),
        });
        const [payment] = await tx
          .insert(payments)
          .values({
            invoiceId: invoice.id,
            tenantId: first.tenantId,
            resellerId: reseller.resellerId,
            status: 'SUCCEEDED',
            method: 'CASH',
            amountPaise: 117_882n,
            paidAt: new Date(),
            ...by,
          })
          .returning();

        const result = await createBillingActivities(tx, events).cleanupResellerDeletion(
          reseller.resellerId,
        );

        expect(result).toEqual({
          subscriptionsTransferred: 2,
          plansDeactivated: 1,
          configsDeactivated: 1,
        });
        const subs = await tx
          .select({
            id: subscriptions.id,
            resellerId: subscriptions.resellerId,
            planId: subscriptions.planId,
            status: subscriptions.status,
            gatewaySubscriptionId: subscriptions.gatewaySubscriptionId,
            gatewayProvider: subscriptions.gatewayProvider,
            updatedBy: subscriptions.updatedBy,
          })
          .from(subscriptions)
          .where(inArray(subscriptions.id, [active.id, cancelled.id]))
          .orderBy(subscriptions.id);
        // The owner's rules: a moved subscription keeps its plan and price, and no longer names
        // the deleted reseller's gateway.
        expect(subs).toEqual(
          [
            {
              id: active.id,
              resellerId: ROVIQ_DIRECT_RESELLER_ID,
              planId: plan.id,
              status: 'ACTIVE',
              gatewaySubscriptionId: null,
              gatewayProvider: null,
              updatedBy: SYSTEM_USER_ID,
            },
            {
              id: cancelled.id,
              resellerId: ROVIQ_DIRECT_RESELLER_ID,
              planId: plan.id,
              status: 'CANCELLED',
              gatewaySubscriptionId: null,
              gatewayProvider: null,
              updatedBy: SYSTEM_USER_ID,
            },
          ].sort((a, b) => a.id.localeCompare(b.id)),
        );
        const planRows = await tx
          .select({ id: plans.id, status: plans.status, updatedBy: plans.updatedBy })
          .from(plans) // allow-base-read: the soft-deleted plan must stay untouched
          .where(inArray(plans.id, [plan.id, deletedPlan.id]));
        expect(planRows.find((p) => p.id === plan.id)).toEqual({
          id: plan.id,
          status: 'INACTIVE',
          updatedBy: SYSTEM_USER_ID,
        });
        expect(planRows.find((p) => p.id === deletedPlan.id)).toEqual({
          id: deletedPlan.id,
          status: 'ACTIVE',
          updatedBy: reseller.userId,
        });
        const [configRow] = await tx
          .select({ status: gatewayConfigs.status, updatedBy: gatewayConfigs.updatedBy })
          .from(gatewayConfigs)
          .where(eq(gatewayConfigs.id, config.id));
        expect(configRow).toEqual({ status: 'INACTIVE', updatedBy: SYSTEM_USER_ID });
        const [invoiceRow] = await tx
          .select({ resellerId: invoices.resellerId })
          .from(invoices)
          .where(eq(invoices.id, invoice.id));
        expect(invoiceRow.resellerId).toBe(reseller.resellerId);
        const [paymentRow] = await tx
          .select({ resellerId: payments.resellerId })
          .from(payments)
          .where(eq(payments.id, payment.id));
        expect(paymentRow.resellerId).toBe(reseller.resellerId);
      });
    });

    it('should leave another reseller’s subscription, plan and gateway config untouched', async () => {
      await rolledBack(async (tx) => {
        await markDeleted(tx, reseller.resellerId);
        await addPlan(tx, reseller.resellerId);
        const otherPlan = await addPlan(tx, otherReseller.resellerId);
        const otherConfig = await addGatewayConfig(tx, otherReseller.resellerId);
        const otherGatewaySubscriptionId = `sub_${randomUUID()}`;
        const otherSub = await addSubscription(tx, {
          tenantId: otherInstitute.tenantId,
          resellerId: otherReseller.resellerId,
          planId: otherPlan.id,
          gatewaySubscriptionId: otherGatewaySubscriptionId,
          gatewayProvider: 'RAZORPAY',
        });

        await createBillingActivities(tx, events).cleanupResellerDeletion(reseller.resellerId);

        const [sub] = await tx
          .select({
            resellerId: subscriptions.resellerId,
            gatewaySubscriptionId: subscriptions.gatewaySubscriptionId,
            gatewayProvider: subscriptions.gatewayProvider,
            updatedBy: subscriptions.updatedBy,
          })
          .from(subscriptions)
          .where(eq(subscriptions.id, otherSub.id));
        expect(sub).toEqual({
          resellerId: otherReseller.resellerId,
          gatewaySubscriptionId: otherGatewaySubscriptionId,
          gatewayProvider: 'RAZORPAY',
          updatedBy: reseller.userId,
        });
        const [planRow] = await tx
          .select({ status: plans.status })
          .from(plans)
          .where(eq(plans.id, otherPlan.id));
        expect(planRow.status).toBe('ACTIVE');
        const [configRow] = await tx
          .select({ status: gatewayConfigs.status })
          .from(gatewayConfigs)
          .where(eq(gatewayConfigs.id, otherConfig.id));
        expect(configRow.status).toBe('ACTIVE');
      });
    });

    it('should complete with zero counts for a reseller with no billing rows, and on a second run', async () => {
      await rolledBack(async (tx) => {
        await markDeleted(tx, reseller.resellerId);
        const activities = createBillingActivities(tx, events);
        const zero = { subscriptionsTransferred: 0, plansDeactivated: 0, configsDeactivated: 0 };

        expect(await activities.cleanupResellerDeletion(reseller.resellerId)).toEqual(zero);

        const plan = await addPlan(tx, reseller.resellerId);
        await addGatewayConfig(tx, reseller.resellerId);
        await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        expect(await activities.cleanupResellerDeletion(reseller.resellerId)).toEqual({
          subscriptionsTransferred: 1,
          plansDeactivated: 1,
          configsDeactivated: 1,
        });
        expect(await activities.cleanupResellerDeletion(reseller.resellerId)).toEqual(zero);
      });
    });
  });

  it('should move nothing for a reseller that is not deleted', async () => {
    await rolledBack(async (tx) => {
      const plan = await addPlan(tx, reseller.resellerId);
      const config = await addGatewayConfig(tx, reseller.resellerId);
      const sub = await addSubscription(tx, {
        tenantId: first.tenantId,
        resellerId: reseller.resellerId,
        planId: plan.id,
      });

      expect(
        await createBillingActivities(tx, events).cleanupResellerDeletion(reseller.resellerId),
      ).toEqual({ subscriptionsTransferred: 0, plansDeactivated: 0, configsDeactivated: 0 });

      const [subRow] = await tx
        .select({ resellerId: subscriptions.resellerId })
        .from(subscriptions)
        .where(eq(subscriptions.id, sub.id));
      expect(subRow.resellerId).toBe(reseller.resellerId);
      const [planRow] = await tx
        .select({ status: plans.status })
        .from(plans)
        .where(eq(plans.id, plan.id));
      expect(planRow.status).toBe('ACTIVE');
      const [configRow] = await tx
        .select({ status: gatewayConfigs.status })
        .from(gatewayConfigs)
        .where(eq(gatewayConfigs.id, config.id));
      expect(configRow.status).toBe('ACTIVE');
    });
  });

  describe('the sweeping activities write SYSTEM_USER_ID', () => {
    it('should generate a renewal invoice created and updated by the system user', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodEnd: new Date(Date.now() + 2 * DAY),
        });

        await createBillingActivities(tx, events).processRenewals();

        const rows = await tx
          .select({ createdBy: invoices.createdBy, updatedBy: invoices.updatedBy })
          .from(invoices)
          .where(eq(invoices.subscriptionId, sub.id));
        expect(rows).toEqual([{ createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID }]);
      });
    });

    it('should not renew a subscription whose cancel at period end is pending', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          cancelledAt: new Date(),
          currentPeriodEnd: new Date(Date.now() + 2 * DAY),
        });

        await createBillingActivities(tx, events).processRenewals();

        const rows = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.subscriptionId, sub.id));
        expect(rows).toEqual([]);
      });
    });

    it('should cancel a subscription past its grace period as the system user', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAST_DUE',
          pastDueSince: new Date(Date.now() - 8 * DAY),
        });

        await createBillingActivities(tx, events).cancelGracePeriodExpired();

        const [row] = await tx
          .select({ status: subscriptions.status, updatedBy: subscriptions.updatedBy })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(row).toEqual({ status: 'CANCELLED', updatedBy: SYSTEM_USER_ID });
      });
    });

    it('should expire a finished trial as the system user', async () => {
      const trialEndsAt = new Date(Date.now() - DAY);
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'TRIALING',
          trialEndsAt,
        });

        await createBillingActivities(tx, events).processTrialExpiry();

        const [row] = await tx
          .select({
            status: subscriptions.status,
            updatedBy: subscriptions.updatedBy,
            endedAt: subscriptions.endedAt,
          })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        // The trial ends when it was due to, not when the daily run noticed.
        expect(row).toEqual({ status: 'EXPIRED', updatedBy: SYSTEM_USER_ID, endedAt: trialEndsAt });
      });
    });

    it('should mark a sent invoice past its due date overdue as the system user', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        const invoice = await addInvoice(tx, {
          tenantId: first.tenantId,
          subscriptionId: sub.id,
          resellerId: reseller.resellerId,
          status: 'SENT',
          dueAt: new Date(Date.now() - DAY),
        });

        await createBillingActivities(tx, events).markOverdueInvoices();

        const [row] = await tx
          .select({ status: invoices.status, updatedBy: invoices.updatedBy })
          .from(invoices)
          .where(eq(invoices.id, invoice.id));
        expect(row).toEqual({ status: 'OVERDUE', updatedBy: SYSTEM_USER_ID });
      });
    });

    it('should reverse an expired UPI verification as the system user', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        const invoice = await addInvoice(tx, {
          tenantId: first.tenantId,
          subscriptionId: sub.id,
          resellerId: reseller.resellerId,
          status: 'PAID',
          paidAmount: 117_882n,
          dueAt: new Date(Date.now() - DAY),
        });
        const [payment] = await tx
          .insert(payments)
          .values({
            invoiceId: invoice.id,
            tenantId: first.tenantId,
            resellerId: reseller.resellerId,
            status: 'SUCCEEDED',
            method: 'UPI_P2P',
            amountPaise: 117_882n,
            utrNumber: `${Date.now()}`.slice(0, 12),
            verificationStatus: 'PENDING_VERIFICATION',
            verificationDeadline: new Date(Date.now() - 60_000),
            paidAt: new Date(),
            ...by,
          })
          .returning();

        await createBillingActivities(tx, events).expireUpiVerifications();

        const [paymentRow] = await tx
          .select({ status: payments.status, updatedBy: payments.updatedBy })
          .from(payments)
          .where(eq(payments.id, payment.id));
        expect(paymentRow).toEqual({ status: 'FAILED', updatedBy: SYSTEM_USER_ID });
        const [invoiceRow] = await tx
          .select({ status: invoices.status, updatedBy: invoices.updatedBy })
          .from(invoices)
          .where(eq(invoices.id, invoice.id));
        expect(invoiceRow).toEqual({ status: 'OVERDUE', updatedBy: SYSTEM_USER_ID });
        const [subRow] = await tx
          .select({ status: subscriptions.status, updatedBy: subscriptions.updatedBy })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(subRow).toEqual({ status: 'PAST_DUE', updatedBy: SYSTEM_USER_ID });
      });
    });
  });

  describe('renewal', () => {
    it('should number a renewal invoice from the reseller’s sequence and announce it', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const periodEnd = new Date(Date.now() + 2 * DAY);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodEnd: periodEnd,
        });

        const activities = createBillingActivities(tx, events);
        await activities.processRenewals();
        // A second run the same day bills nothing more.
        await activities.processRenewals();

        const rows = await tx
          .select({
            id: invoices.id,
            invoiceNumber: invoices.invoiceNumber,
            periodStart: invoices.periodStart,
            totalAmount: invoices.totalAmount,
            status: invoices.status,
          })
          .from(invoices)
          .where(eq(invoices.subscriptionId, sub.id));
        expect(rows).toHaveLength(1);
        expect(rows[0].invoiceNumber).toMatch(/^RVQ-\d{4}-\d{5}$/);
        expect(rows[0]).toMatchObject({
          periodStart: periodEnd,
          totalAmount: 117_882n,
          status: 'SENT',
        });
        expect(events.emit).toHaveBeenCalledWith(EVENT_PATTERNS.BILLING.invoice.generated, {
          invoiceId: rows[0].id,
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          totalAmount: 117_882,
        });
        // The period has not ended, so it is not moved.
        const [row] = await tx
          .select({ currentPeriodEnd: subscriptions.currentPeriodEnd })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(row.currentPeriodEnd).toEqual(periodEnd);
      });
    });

    it('should start the next period where the ended one stopped', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const periodEnd = new Date('2026-11-15T10:00:00.000Z');
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodStart: new Date('2026-10-15T10:00:00.000Z'),
          currentPeriodEnd: periodEnd,
        });

        const result = await createBillingActivities(tx, events).processRenewals();

        expect(result.periodsStarted).toBeGreaterThanOrEqual(1);
        const [row] = await tx
          .select({
            currentPeriodStart: subscriptions.currentPeriodStart,
            currentPeriodEnd: subscriptions.currentPeriodEnd,
            status: subscriptions.status,
            updatedBy: subscriptions.updatedBy,
          })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(row).toEqual({
          currentPeriodStart: periodEnd,
          currentPeriodEnd: new Date('2026-12-15T10:00:00.000Z'),
          status: 'ACTIVE',
          updatedBy: SYSTEM_USER_ID,
        });
        const billed = await tx
          .select({ periodStart: invoices.periodStart })
          .from(invoices)
          .where(eq(invoices.subscriptionId, sub.id));
        expect(billed).toEqual([{ periodStart: periodEnd }]);
      });
    });

    it('should move the period of a free plan without an invoice', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        await tx.update(plans).set({ amount: 0n }).where(eq(plans.id, plan.id));
        const periodEnd = new Date(Date.now() - DAY);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodEnd: periodEnd,
        });

        await createBillingActivities(tx, events).processRenewals();

        const billed = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.subscriptionId, sub.id));
        expect(billed).toEqual([]);
        const [row] = await tx
          .select({ currentPeriodStart: subscriptions.currentPeriodStart })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(row.currentPeriodStart).toEqual(periodEnd);
      });
    });

    it('should never invoice a test institute, still move its period, and bill a real one', async () => {
      await rolledBack(async (tx) => {
        await tx.update(institutes).set({ isDemo: true }).where(eq(institutes.id, second.tenantId));
        const plan = await addPlan(tx, reseller.resellerId);
        const periodEnd = new Date(Date.now() - DAY);
        const test = await addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodEnd: periodEnd,
        });
        const real = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          currentPeriodEnd: periodEnd,
        });

        await createBillingActivities(tx, events).processRenewals();

        const billed = await tx
          .select({ subscriptionId: invoices.subscriptionId, tenantId: invoices.tenantId })
          .from(invoices)
          .where(inArray(invoices.subscriptionId, [test.id, real.id]));
        expect(billed).toEqual([{ subscriptionId: real.id, tenantId: first.tenantId }]);
        expect(events.emit).not.toHaveBeenCalledWith(
          EVENT_PATTERNS.BILLING.invoice.generated,
          expect.objectContaining({ tenantId: second.tenantId }),
        );
        const [row] = await tx
          .select({ currentPeriodStart: subscriptions.currentPeriodStart })
          .from(subscriptions)
          .where(eq(subscriptions.id, test.id));
        expect(row.currentPeriodStart).toEqual(periodEnd);
      });
    });

    it('should neither bill nor move a past-due or paused subscription', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const periodEnd = new Date(Date.now() - DAY);
        const pastDue = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAST_DUE',
          currentPeriodEnd: periodEnd,
        });
        const paused = await addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAUSED',
          currentPeriodEnd: periodEnd,
        });

        await createBillingActivities(tx, events).processRenewals();

        const ids = [pastDue.id, paused.id];
        const billed = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(inArray(invoices.subscriptionId, ids));
        expect(billed).toEqual([]);
        const rows = await tx
          .select({ currentPeriodEnd: subscriptions.currentPeriodEnd })
          .from(subscriptions)
          .where(inArray(subscriptions.id, ids));
        expect(rows).toEqual([{ currentPeriodEnd: periodEnd }, { currentPeriodEnd: periodEnd }]);
      });
    });
  });

  describe('past due', () => {
    it('should put the subscription of an overdue invoice past due and date it', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        const paused = await addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAUSED',
        });
        for (const [subscription, tenantId, status] of [
          [sub, first.tenantId, 'PARTIALLY_PAID'],
          [paused, second.tenantId, 'SENT'],
        ] as const) {
          await addInvoice(tx, {
            tenantId,
            subscriptionId: subscription.id,
            resellerId: reseller.resellerId,
            status,
            dueAt: new Date(Date.now() - DAY),
          });
        }

        const before = Date.now();
        await createBillingActivities(tx, events).markOverdueInvoices();

        const overdue = await tx
          .select({ status: invoices.status })
          .from(invoices)
          .where(inArray(invoices.subscriptionId, [sub.id, paused.id]));
        expect(overdue).toEqual([{ status: 'OVERDUE' }, { status: 'OVERDUE' }]);
        const [row] = await tx
          .select({ status: subscriptions.status, pastDueSince: subscriptions.pastDueSince })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(row.status).toBe('PAST_DUE');
        // Set by the trigger, with the transaction's start time.
        expect(row.pastDueSince?.getTime()).toBeLessThanOrEqual(Date.now());
        expect(row.pastDueSince?.getTime()).toBeGreaterThan(before - 60_000);
        // Only an active subscription goes past due.
        const [pausedRow] = await tx
          .select({ status: subscriptions.status })
          .from(subscriptions)
          .where(eq(subscriptions.id, paused.id));
        expect(pausedRow.status).toBe('PAUSED');
        expect(events.emit).toHaveBeenCalledWith(
          EVENT_PATTERNS.BILLING.subscription.status_changed,
          { subscriptionId: sub.id, tenantId: first.tenantId, resellerId: reseller.resellerId },
        );
      });
    });

    it('should count the grace from the day the subscription went past due, not its last write', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const recent = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAST_DUE',
          pastDueSince: new Date(Date.now() - 6 * DAY),
          updatedAt: new Date(Date.now() - 20 * DAY),
        });
        const old = await addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'PAST_DUE',
          pastDueSince: new Date(Date.now() - 8 * DAY),
        });
        // A later write to the subscription does not restart its grace.
        await tx
          .update(subscriptions)
          .set({ metadata: { note: 'touched' }, updatedAt: new Date() })
          .where(eq(subscriptions.id, old.id));

        await createBillingActivities(tx, events).cancelGracePeriodExpired();

        const rows = await tx
          .select({
            id: subscriptions.id,
            status: subscriptions.status,
            pastDueSince: subscriptions.pastDueSince,
          })
          .from(subscriptions)
          .where(inArray(subscriptions.id, [recent.id, old.id]));
        expect(rows.find((r) => r.id === recent.id)?.status).toBe('PAST_DUE');
        // Leaving PAST_DUE clears the date.
        expect(rows.find((r) => r.id === old.id)).toMatchObject({
          status: 'CANCELLED',
          pastDueSince: null,
        });
        expect(events.emit).toHaveBeenCalledWith(EVENT_PATTERNS.BILLING.subscription.cancelled, {
          subscriptionId: old.id,
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
        });
        expect(events.emit).not.toHaveBeenCalledWith(
          EVENT_PATTERNS.BILLING.subscription.cancelled,
          expect.objectContaining({ subscriptionId: recent.id }),
        );
      });
    });

    it('should leave the subscription active when an expired UPI proof was for an invoice not yet due', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const sub = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        const invoice = await addInvoice(tx, {
          tenantId: first.tenantId,
          subscriptionId: sub.id,
          resellerId: reseller.resellerId,
          status: 'PAID',
          paidAmount: 117_882n,
          dueAt: new Date(Date.now() + 15 * DAY),
        });
        await addExpiredUpiPayment(tx, invoice.id, first.tenantId);

        await createBillingActivities(tx, events).expireUpiVerifications();

        const [invoiceRow] = await tx
          .select({ status: invoices.status, paidAmount: invoices.paidAmount })
          .from(invoices)
          .where(eq(invoices.id, invoice.id));
        expect(invoiceRow).toEqual({ status: 'SENT', paidAmount: 0n });
        const [subRow] = await tx
          .select({ status: subscriptions.status })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id));
        expect(subRow.status).toBe('ACTIVE');
      });
    });

    it('should not touch the institute’s new subscription when the expired proof paid an ended one', async () => {
      await rolledBack(async (tx) => {
        const plan = await addPlan(tx, reseller.resellerId);
        const ended = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'CANCELLED',
        });
        const current = await addSubscription(tx, {
          tenantId: first.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
        });
        const invoice = await addInvoice(tx, {
          tenantId: first.tenantId,
          subscriptionId: ended.id,
          resellerId: reseller.resellerId,
          status: 'PAID',
          paidAmount: 117_882n,
          dueAt: new Date(Date.now() - DAY),
        });
        await addExpiredUpiPayment(tx, invoice.id, first.tenantId);

        await createBillingActivities(tx, events).expireUpiVerifications();

        const rows = await tx
          .select({ id: subscriptions.id, status: subscriptions.status })
          .from(subscriptions)
          .where(inArray(subscriptions.id, [ended.id, current.id]));
        expect(rows.find((r) => r.id === current.id)?.status).toBe('ACTIVE');
        expect(rows.find((r) => r.id === ended.id)?.status).toBe('CANCELLED');
      });
    });
  });

  describe('what the reseller role may write', () => {
    it('should refuse the reseller role billing’s own dates and a delete', async () => {
      const plan = await withAdmin(db, mkAdminCtx(ORIGIN), (tx) =>
        addPlan(tx, reseller.resellerId),
      );
      const sub = await withAdmin(db, mkAdminCtx(ORIGIN), (tx) =>
        addSubscription(tx, {
          tenantId: second.tenantId,
          resellerId: reseller.resellerId,
          planId: plan.id,
          status: 'CANCELLED',
        }),
      );
      const asReseller = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
        withReseller(db, mkResellerCtx(reseller.resellerId, ORIGIN), fn);

      for (const set of [
        { endedAt: new Date() },
        { graceHandledAt: new Date() },
        { graceWarnedAt: new Date() },
        { pastDueSince: new Date() },
        { tenantId: first.tenantId },
      ]) {
        await expect(
          asReseller((tx) => tx.update(subscriptions).set(set).where(eq(subscriptions.id, sub.id))),
        ).rejects.toMatchObject({ cause: { code: '42501' } });
      }
      await expect(
        asReseller((tx) => tx.delete(subscriptions).where(eq(subscriptions.id, sub.id))),
      ).rejects.toMatchObject({ cause: { code: '42501' } });

      // What its services write still passes.
      await asReseller((tx) =>
        tx
          .update(subscriptions)
          .set({ cancelReason: 'asked by the institute', updatedAt: new Date() })
          .where(eq(subscriptions.id, sub.id)),
      );
      const [row] = await withAdmin(db, mkAdminCtx(ORIGIN), (tx) =>
        tx
          .select({ cancelReason: subscriptions.cancelReason, endedAt: subscriptions.endedAt })
          .from(subscriptions)
          .where(eq(subscriptions.id, sub.id)),
      );
      expect(row.cancelReason).toBe('asked by the institute');
      expect(row.endedAt).not.toBeNull();
    });
  });
});
