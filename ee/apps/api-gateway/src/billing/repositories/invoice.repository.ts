import { Inject, Injectable } from '@nestjs/common';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  institutes,
  institutesLive,
  mkResellerCtx,
  SYSTEM_USER_ID,
  uniqueViolationConstraint,
  withReseller,
} from '@roviq/database';
import { invoices, resellerInvoiceSequences, subscriptions } from '@roviq/ee-database';
import { getRequestContext } from '@roviq/request-context';
import { and, count, desc, eq, gte, lte, notInArray, type SQL, sql } from 'drizzle-orm';
import { olderThanRow } from './older-than-row.ts';

@Injectable()
export class InvoiceRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {}

  /** Webhook endpoints are unauthenticated — fall back to SYSTEM_USER_ID */
  private get userId(): string {
    return getRequestContext().userId || SYSTEM_USER_ID;
  }

  async nextInvoiceNumber(resellerId: string, resellerCode: string): Promise<string> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), (tx) =>
      nextInvoiceNumberIn(tx, resellerId, resellerCode),
    );
  }

  async create(resellerId: string, data: typeof invoices.$inferInsert) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const [invoice] = await tx.insert(invoices).values(data).returning();
      return invoice;
    });
  }

  /**
   * Inserts an invoice, or reports that its subscription already has a live invoice for the
   * same period (the unique index `invoices_subscription_period_key`).
   */
  async createForPeriod(
    resellerId: string,
    data: typeof invoices.$inferInsert,
  ): Promise<{ kind: 'ok'; invoice: typeof invoices.$inferSelect } | { kind: 'period_billed' }> {
    try {
      return { kind: 'ok', invoice: await this.create(resellerId, data) };
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'invoices_subscription_period_key') {
        return { kind: 'period_billed' };
      }
      throw err;
    }
  }

  /**
   * Whether the subscription already has an invoice for the period that starts at
   * `periodStart` and is neither cancelled nor refunded (the rule of the unique index
   * `invoices_subscription_period_key`).
   */
  /** The reseller's institute is a test institute (`is_demo`), which is never billed. */
  async isTestInstitute(resellerId: string, tenantId: string): Promise<boolean> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const [institute] = await tx
        .select({ isDemo: institutesLive.isDemo })
        .from(institutesLive)
        .where(and(eq(institutesLive.id, tenantId), eq(institutesLive.resellerId, resellerId)))
        .limit(1);
      return institute?.isDemo === true;
    });
  }

  async hasLiveInvoiceForPeriod(
    resellerId: string,
    subscriptionId: string,
    periodStart: Date,
  ): Promise<boolean> {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const [row] = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(
            eq(invoices.subscriptionId, subscriptionId),
            eq(invoices.periodStart, periodStart),
            notInArray(invoices.status, ['CANCELLED', 'REFUNDED']),
          ),
        )
        .limit(1);
      return row !== undefined;
    });
  }

  async findById(resellerId: string, id: string) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, id)).limit(1);
      return invoice ?? null;
    });
  }

  async updateStatus(resellerId: string, id: string, data: Partial<typeof invoices.$inferInsert>) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const [invoice] = await tx
        .update(invoices)
        .set({ ...data, updatedAt: new Date(), updatedBy: this.userId })
        .where(eq(invoices.id, id))
        .returning();
      return invoice;
    });
  }

  async findByResellerId(
    resellerId: string,
    params: {
      tenantId?: string;
      status?: string;
      from?: Date;
      to?: Date;
      first: number;
      after?: string;
    },
  ) {
    return withReseller(this.db, mkResellerCtx(resellerId, 'repository:invoice'), async (tx) => {
      const conditions: SQL[] = [];
      if (params.tenantId) conditions.push(eq(invoices.tenantId, params.tenantId));
      if (params.status) {
        conditions.push(
          eq(invoices.status, params.status as (typeof invoices.$inferSelect)['status']),
        );
      }
      if (params.from) conditions.push(gte(invoices.createdAt, params.from));
      if (params.to) conditions.push(lte(invoices.createdAt, params.to));

      if (params.after) {
        const scope = params.tenantId ? eq(invoices.tenantId, params.tenantId) : undefined;
        conditions.push(await olderThanRow(tx, invoices, params.after, scope));
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      const [items, [{ total }]] = await Promise.all([
        tx
          .select({
            invoice: invoices,
            subscription: { id: subscriptions.id, tenantId: subscriptions.tenantId },
            institute: { id: institutes.id, name: institutes.name },
          })
          .from(invoices)
          .innerJoin(subscriptions, eq(invoices.subscriptionId, subscriptions.id))
          .innerJoin(institutes, eq(invoices.tenantId, institutes.id)) // allow-base-read: history rows keep the institute name after it is deleted
          .where(where)
          .orderBy(desc(invoices.createdAt), desc(invoices.id))
          .limit(params.first),
        tx.select({ total: count() }).from(invoices).where(where),
      ]);

      return {
        items: items.map((row) => ({
          ...row.invoice,
          subscription: { id: row.subscription.id, institute: row.institute },
        })),
        totalCount: total,
      };
    });
  }
}

/**
 * Takes the reseller's next invoice number, {RESELLER_CODE}-{YYYY}-{SEQUENCE}, inside the
 * caller's transaction. The sequence restarts at 1 each year.
 */
export async function nextInvoiceNumberIn(
  tx: DrizzleDB,
  resellerId: string,
  resellerCode: string,
): Promise<string> {
  const year = new Date().getFullYear();
  const [row] = await tx
    .insert(resellerInvoiceSequences)
    .values({ resellerId, currentYear: year, lastSequence: 1 })
    .onConflictDoUpdate({
      target: resellerInvoiceSequences.resellerId,
      set: {
        lastSequence: sql`CASE
          WHEN ${resellerInvoiceSequences.currentYear} = ${year}
          THEN ${resellerInvoiceSequences.lastSequence} + 1
          ELSE 1
        END`,
        currentYear: year,
      },
    })
    .returning({ lastSequence: resellerInvoiceSequences.lastSequence });
  return `${resellerCode}-${year}-${String(row.lastSequence).padStart(5, '0')}`;
}
