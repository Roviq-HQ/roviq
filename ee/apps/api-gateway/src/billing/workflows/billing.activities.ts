import { Logger } from '@nestjs/common';
import { ResellerStatus } from '@roviq/common-types';
import {
  type DrizzleDB,
  i18nDisplay,
  institutes,
  mkAdminCtx,
  ROVIQ_DIRECT_RESELLER_ID,
  resellers,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { BillingPeriod } from '@roviq/domain';
import type { BillingInterval } from '@roviq/ee-billing-types';
import { gatewayConfigs, invoices, payments, plans, subscriptions } from '@roviq/ee-database';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS, type EventPattern } from '@roviq/nats-jetstream';
import { and, eq, inArray, isNull, lt, lte, notInArray } from 'drizzle-orm';
import { nextInvoiceNumberIn } from '../repositories/invoice.repository.ts';
import {
  GST_RATE,
  GST_SAC_CODE,
  INVOICE_DUE_DAYS,
  PAST_DUE_GRACE_DAYS,
  RENEWAL_LEAD_DAYS,
  RESELLER_INVOICE_CODE,
} from './billing.constants.ts';

const logger = new Logger('BillingActivities');
const DAY_MS = 86_400_000;

const SUBSCRIPTION_REF = {
  id: subscriptions.id,
  tenantId: subscriptions.tenantId,
  resellerId: subscriptions.resellerId,
};
type SubscriptionRef = { id: string; tenantId: string; resellerId: string };

/** What the activities need of the event bus; events go out after their transaction commits. */
export type BillingEvents = Pick<EventBusService, 'emit'>;

export interface BillingActivities {
  /**
   * For active subscriptions with no cancel pending: invoices the next period of a paid plan
   * RENEWAL_LEAD_DAYS before the current one ends, and starts the next period when it has ended.
   */
  processRenewals(): Promise<{ invoicesGenerated: number; periodsStarted: number }>;
  /** Cancels subscriptions that have been past due for PAST_DUE_GRACE_DAYS. */
  cancelGracePeriodExpired(): Promise<{ cancelled: number }>;
  /** Expires trials past their end date. */
  processTrialExpiry(): Promise<{ expired: number }>;
  /** Marks unpaid invoices past their due date overdue; their active subscription goes past due. */
  markOverdueInvoices(): Promise<{ marked: number; pastDue: number }>;
  /** Clean up billing data when a reseller is deleted */
  cleanupResellerDeletion(resellerId: string): Promise<{
    subscriptionsTransferred: number;
    plansDeactivated: number;
    configsDeactivated: number;
  }>;
  /** Expire PENDING_VERIFICATION UPI payments past 24h deadline — full reversal */
  expireUpiVerifications(): Promise<{ expired: number }>;
}

export function createBillingActivities(db: DrizzleDB, events: BillingEvents): BillingActivities {
  function emitSubscription(pattern: EventPattern, sub: SubscriptionRef): void {
    const data = { subscriptionId: sub.id, tenantId: sub.tenantId, resellerId: sub.resellerId };
    events.emit(pattern, data);
    events.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, data);
  }

  return {
    async processRenewals() {
      const now = new Date();
      const result = await withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) => {
        const leadDate = new Date(now.getTime() + RENEWAL_LEAD_DAYS * DAY_MS);

        // A subscription cancelled at period end gets no renewal: the lapse workflow ends it.
        const rows = await tx
          .select({
            id: subscriptions.id,
            tenantId: subscriptions.tenantId,
            resellerId: subscriptions.resellerId,
            currentPeriodEnd: subscriptions.currentPeriodEnd,
            planName: plans.name,
            planAmount: plans.amount,
            planCurrency: plans.currency,
            planInterval: plans.interval,
            testInstitute: institutes.isDemo,
          })
          .from(subscriptions)
          .innerJoin(plans, eq(subscriptions.planId, plans.id)) // allow-base-read: billing records keep their plan after it is deleted
          .innerJoin(institutes, eq(institutes.id, subscriptions.tenantId)) // allow-base-read: a deleted test institute is still never billed
          .where(
            and(
              eq(subscriptions.status, 'ACTIVE'),
              isNull(subscriptions.cancelledAt),
              lte(subscriptions.currentPeriodEnd, leadDate),
            ),
          );

        const generated: {
          invoiceId: string;
          tenantId: string;
          resellerId: string;
          total: number;
        }[] = [];
        let periodsStarted = 0;
        for (const sub of rows) {
          const periodEnd = sub.currentPeriodEnd;
          if (!periodEnd) continue;
          const next = BillingPeriod.fromInterval(periodEnd, sub.planInterval as BillingInterval);
          const subtotal = Number(sub.planAmount);

          // A test institute (the sandbox, the demo institute) is never invoiced; its periods
          // still advance.
          if (subtotal > 0 && !sub.testInstitute) {
            // The rule of the unique index `invoices_subscription_period_key`.
            const [existing] = await tx
              .select({ id: invoices.id })
              .from(invoices)
              .where(
                and(
                  eq(invoices.subscriptionId, sub.id),
                  eq(invoices.periodStart, next.start),
                  notInArray(invoices.status, ['CANCELLED', 'REFUNDED']),
                ),
              )
              .limit(1);
            if (!existing) {
              const tax = Math.round((subtotal * GST_RATE) / 100);
              const total = subtotal + tax;
              const [invoice] = await tx
                .insert(invoices)
                .values({
                  tenantId: sub.tenantId,
                  subscriptionId: sub.id,
                  resellerId: sub.resellerId,
                  invoiceNumber: await nextInvoiceNumberIn(
                    tx,
                    sub.resellerId,
                    RESELLER_INVOICE_CODE,
                  ),
                  status: 'SENT',
                  subtotalAmount: BigInt(subtotal),
                  taxAmount: BigInt(tax),
                  totalAmount: BigInt(total),
                  paidAmount: 0n,
                  currency: sub.planCurrency,
                  periodStart: next.start,
                  periodEnd: next.end,
                  issuedAt: now,
                  dueAt: new Date(now.getTime() + INVOICE_DUE_DAYS * DAY_MS),
                  lineItems: [
                    {
                      description: `Subscription: ${i18nDisplay(sub.planName as Record<string, string>) || 'Plan'}`,
                      quantity: 1,
                      unitAmountPaise: String(subtotal),
                      totalAmountPaise: String(subtotal),
                      taxRate: GST_RATE,
                      taxAmountPaise: String(tax),
                      sacCode: GST_SAC_CODE,
                    },
                  ],
                  taxBreakdown: { gst: { rate: GST_RATE, amount: tax, sacCode: GST_SAC_CODE } },
                  createdBy: SYSTEM_USER_ID,
                  updatedBy: SYSTEM_USER_ID,
                })
                .returning({ id: invoices.id });
              generated.push({
                invoiceId: invoice.id,
                tenantId: sub.tenantId,
                resellerId: sub.resellerId,
                total,
              });
            }
          }

          // The period ended: the next one starts where it stopped, paid or not. An unpaid
          // renewal invoice makes the subscription past due once its due date passes.
          if (periodEnd.getTime() <= now.getTime()) {
            const started = await tx
              .update(subscriptions)
              .set({
                currentPeriodStart: next.start,
                currentPeriodEnd: next.end,
                updatedAt: now,
                updatedBy: SYSTEM_USER_ID,
              })
              .where(
                and(
                  eq(subscriptions.id, sub.id),
                  eq(subscriptions.status, 'ACTIVE'),
                  eq(subscriptions.currentPeriodEnd, periodEnd),
                ),
              )
              .returning({ id: subscriptions.id });
            periodsStarted += started.length;
          }
        }
        return { generated, periodsStarted };
      });

      for (const { invoiceId, tenantId, resellerId, total } of result.generated) {
        events.emit(EVENT_PATTERNS.BILLING.invoice.generated, {
          invoiceId,
          tenantId,
          resellerId,
          totalAmount: total,
        });
      }
      logger.log(
        `Renewals: ${result.generated.length} invoices, ${result.periodsStarted} periods started`,
      );
      return { invoicesGenerated: result.generated.length, periodsStarted: result.periodsStarted };
    },

    async cancelGracePeriodExpired() {
      const now = new Date();
      const cancelled = await withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) =>
        tx
          .update(subscriptions)
          .set({
            status: 'CANCELLED',
            cancelledAt: now,
            cancelReason: 'Grace period expired',
            updatedAt: now,
            updatedBy: SYSTEM_USER_ID,
          })
          .where(
            and(
              eq(subscriptions.status, 'PAST_DUE'),
              lte(
                subscriptions.pastDueSince,
                new Date(now.getTime() - PAST_DUE_GRACE_DAYS * DAY_MS),
              ),
            ),
          )
          .returning(SUBSCRIPTION_REF),
      );

      for (const sub of cancelled) {
        emitSubscription(EVENT_PATTERNS.BILLING.subscription.cancelled, sub);
      }
      logger.log(`Cancelled ${cancelled.length} subscriptions after grace period`);
      return { cancelled: cancelled.length };
    },

    async processTrialExpiry() {
      const now = new Date();
      const expired = await withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) =>
        tx
          .update(subscriptions)
          // A trial ends when it was due to, not when this daily run noticed.
          .set({
            status: 'EXPIRED',
            endedAt: subscriptions.trialEndsAt,
            updatedAt: now,
            updatedBy: SYSTEM_USER_ID,
          })
          .where(and(eq(subscriptions.status, 'TRIALING'), lte(subscriptions.trialEndsAt, now)))
          .returning(SUBSCRIPTION_REF),
      );

      for (const sub of expired) emitSubscription(EVENT_PATTERNS.BILLING.subscription.expired, sub);
      logger.log(`Trial expiry: ${expired.length} expired`);
      return { expired: expired.length };
    },

    async markOverdueInvoices() {
      const now = new Date();
      const result = await withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) => {
        const marked = await tx
          .update(invoices)
          .set({ status: 'OVERDUE', updatedAt: now, updatedBy: SYSTEM_USER_ID })
          .where(
            and(inArray(invoices.status, ['SENT', 'PARTIALLY_PAID']), lte(invoices.dueAt, now)),
          )
          .returning({ subscriptionId: invoices.subscriptionId });

        const subscriptionIds = [...new Set(marked.map((invoice) => invoice.subscriptionId))];
        const pastDue =
          subscriptionIds.length === 0
            ? []
            : await tx
                .update(subscriptions)
                .set({ status: 'PAST_DUE', updatedAt: now, updatedBy: SYSTEM_USER_ID })
                .where(
                  and(
                    inArray(subscriptions.id, subscriptionIds),
                    eq(subscriptions.status, 'ACTIVE'),
                  ),
                )
                .returning(SUBSCRIPTION_REF);
        return { marked: marked.length, pastDue };
      });

      for (const sub of result.pastDue) {
        events.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, {
          subscriptionId: sub.id,
          tenantId: sub.tenantId,
          resellerId: sub.resellerId,
        });
      }
      logger.log(
        `Overdue: ${result.marked} invoices, ${result.pastDue.length} subscriptions past due`,
      );
      return { marked: result.marked, pastDue: result.pastDue.length };
    },

    async cleanupResellerDeletion(resellerId: string) {
      return withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) => {
        const [reseller] = await tx
          .select({ status: resellers.status })
          .from(resellers) // allow-base-read: the Live view hides the deleted reseller this needs
          .where(eq(resellers.id, resellerId));
        if (reseller?.status !== ResellerStatus.DELETED) {
          logger.warn(`Reseller ${resellerId} is not deleted; billing cleanup skipped`);
          return { subscriptionsTransferred: 0, plansDeactivated: 0, configsDeactivated: 0 };
        }

        // Move subscriptions to the built-in reseller, off the gateway of the deleted reseller.
        const transferred = await tx
          .update(subscriptions)
          .set({
            resellerId: ROVIQ_DIRECT_RESELLER_ID,
            gatewaySubscriptionId: null,
            gatewayProvider: null,
            updatedAt: new Date(),
            updatedBy: SYSTEM_USER_ID,
          })
          .where(eq(subscriptions.resellerId, resellerId))
          .returning({ id: subscriptions.id });

        // Deactivate plans
        const deactivated = await tx
          .update(plans)
          .set({ status: 'INACTIVE', updatedAt: new Date(), updatedBy: SYSTEM_USER_ID })
          .where(
            and(
              eq(plans.resellerId, resellerId),
              eq(plans.status, 'ACTIVE'),
              isNull(plans.deletedAt),
            ),
          )
          .returning({ id: plans.id });

        // Deactivate gateway configs
        const configs = await tx
          .update(gatewayConfigs)
          .set({ status: 'INACTIVE', updatedAt: new Date(), updatedBy: SYSTEM_USER_ID })
          .where(
            and(
              eq(gatewayConfigs.resellerId, resellerId),
              eq(gatewayConfigs.status, 'ACTIVE'),
              isNull(gatewayConfigs.deletedAt),
            ),
          )
          .returning({ id: gatewayConfigs.id });

        // Historical invoices retain original resellerId (audit trail)

        logger.log(
          `Reseller ${resellerId} cleanup: ${transferred.length} subs transferred, ${deactivated.length} plans deactivated, ${configs.length} configs deactivated`,
        );
        return {
          subscriptionsTransferred: transferred.length,
          plansDeactivated: deactivated.length,
          configsDeactivated: configs.length,
        };
      });
    },

    async expireUpiVerifications() {
      const now = new Date();
      const result = await withAdmin(db, mkAdminCtx('workflow:billing'), async (tx) => {
        const expiredPayments = await tx
          .select({
            id: payments.id,
            invoiceId: payments.invoiceId,
            amountPaise: payments.amountPaise,
          })
          .from(payments)
          .where(
            and(
              eq(payments.verificationStatus, 'PENDING_VERIFICATION'),
              lt(payments.verificationDeadline, now),
            ),
          );

        const pastDue: SubscriptionRef[] = [];
        for (const payment of expiredPayments) {
          await tx
            .update(payments)
            .set({
              status: 'FAILED',
              verificationStatus: 'EXPIRED',
              failedAt: now,
              failureReason: 'UPI verification expired after 24h',
              updatedAt: now,
              updatedBy: SYSTEM_USER_ID,
            })
            .where(eq(payments.id, payment.id));

          // The invoice is owed again, as after a rejected proof.
          const [invoice] = await tx
            .select({
              id: invoices.id,
              subscriptionId: invoices.subscriptionId,
              paidAmount: invoices.paidAmount,
              totalAmount: invoices.totalAmount,
              paidAt: invoices.paidAt,
              dueAt: invoices.dueAt,
            })
            .from(invoices)
            .where(eq(invoices.id, payment.invoiceId))
            .limit(1);
          if (!invoice) continue;

          const isOverdue = invoice.dueAt.getTime() < now.getTime();
          const owed = afterReversal(invoice, payment.amountPaise, isOverdue);
          await tx
            .update(invoices)
            .set({ ...owed, updatedAt: now, updatedBy: SYSTEM_USER_ID })
            .where(eq(invoices.id, invoice.id));

          // Only the invoice's own subscription goes past due, and only for an invoice that
          // is unpaid after its due date.
          if (owed.status !== 'PAID' && isOverdue) {
            const reverted = await tx
              .update(subscriptions)
              .set({ status: 'PAST_DUE', updatedAt: now, updatedBy: SYSTEM_USER_ID })
              .where(
                and(
                  eq(subscriptions.id, invoice.subscriptionId),
                  eq(subscriptions.status, 'ACTIVE'),
                ),
              )
              .returning(SUBSCRIPTION_REF);
            pastDue.push(...reverted);
          }
        }
        return { expired: expiredPayments.length, pastDue };
      });

      for (const sub of result.pastDue) {
        events.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, {
          subscriptionId: sub.id,
          tenantId: sub.tenantId,
          resellerId: sub.resellerId,
        });
      }
      logger.log(`Expired ${result.expired} UPI verifications`);
      return { expired: result.expired };
    },
  };
}

/** An invoice's paid amount and status once a payment that never arrived is taken back. */
function afterReversal(
  invoice: { paidAmount: bigint; totalAmount: bigint; paidAt: Date | null },
  amountPaise: bigint,
  isOverdue: boolean,
) {
  const paid = invoice.paidAmount - amountPaise;
  const paidAmount = paid < 0n ? 0n : paid;
  if (paidAmount >= invoice.totalAmount) {
    return { paidAmount, status: 'PAID' as const, paidAt: invoice.paidAt };
  }
  const unpaid = isOverdue ? ('OVERDUE' as const) : ('SENT' as const);
  return {
    paidAmount,
    status: paidAmount > 0n ? ('PARTIALLY_PAID' as const) : unpaid,
    paidAt: null,
  };
}
