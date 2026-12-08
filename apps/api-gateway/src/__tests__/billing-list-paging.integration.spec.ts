/**
 * The billing lists that take `after` (the id of the last row of the previous page) read on in
 * their order, newest first on (created_at, id): rows written in one millisecond and at one
 * instant are each returned once, and an `after` that names no row of the caller is refused.
 */
import { randomUUID } from 'node:crypto';
import { type DrizzleDB, mkAdminCtx, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import { invoices, payments, plans, subscriptions } from '@roviq/ee-database';
import { PaymentGatewayFactory } from '@roviq/ee-payments';
import { FakeStorageClient, StorageClient } from '@roviq/storage';
import {
  createInstituteToken,
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app/app.module.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const DAY = 86_400_000;

/** One millisecond, four rows: two at the same instant. Index i goes with the i-th smallest id. */
const MICROS = [100, 500, 500, 900];
const at = (micros: number): SQL<Date> =>
  sql`'2026-03-01T10:00:00.123Z'::timestamptz + ${micros}::int * interval '1 microsecond'`;

const LISTS = {
  subscriptionPlans: 'subscriptionPlans(first: $first, after: $after) { id }',
  subscriptions: 'subscriptions(first: $first, after: $after) { id }',
  invoices: 'invoices(first: $first, after: $after) { id }',
  unverifiedPayments: 'unverifiedPayments(first: $first, after: $after) { id }',
  myInvoices: 'myInvoices(first: $first, after: $after) { id }',
  myPaymentHistory: 'myPaymentHistory(first: $first, after: $after) { id }',
} as const;
type List = keyof typeof LISTS;

interface Rows {
  plans: string[];
  subscriptions: string[];
  invoices: string[];
  payments: string[];
}

describe('billing lists read on after a row (integration)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let other: TestReseller;
  let institute: TestInstitute;
  let otherInstitute: TestInstitute;
  /** Another institute of the same reseller, with no billing rows. */
  let sibling: TestInstitute;
  let mine: Rows;
  let theirs: Rows;

  const instituteToken = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
      resellerId: reseller.resellerId,
    });
  const tokenFor = (list: List) =>
    list === 'myInvoices' || list === 'myPaymentHistory'
      ? instituteToken(institute)
      : createResellerToken({
          sub: reseller.userId,
          resellerId: reseller.resellerId,
          membershipId: reseller.membershipId,
          roleId: reseller.roleId,
        });

  const page = (list: List, after: string | null, token = tokenFor(list)) =>
    gqlRequest<Record<string, { id: string }[]>>(result.httpServer, {
      query: `query ($first: Int, $after: String) { ${LISTS[list]} }`,
      variables: { first: 1, after },
      token,
    });

  /** Each list's rows newest first: the largest time, then the larger id at a shared time. */
  const expectedOf = (list: List): string[] => {
    const ids = {
      subscriptionPlans: mine.plans,
      subscriptions: mine.subscriptions,
      invoices: mine.invoices,
      myInvoices: mine.invoices,
      unverifiedPayments: mine.payments,
      myPaymentHistory: mine.payments,
    }[list];
    return [ids[3], ids[2], ids[1], ids[0]];
  };
  const foreignRowOf = (list: List): string =>
    ({
      subscriptionPlans: theirs.plans[0],
      subscriptions: theirs.subscriptions[0],
      invoices: theirs.invoices[0],
      myInvoices: theirs.invoices[0],
      unverifiedPayments: theirs.payments[0],
      myPaymentHistory: theirs.payments[0],
    })[list];

  /** Four rows of each kind, ids sorted, each written at `MICROS[i]` past the same millisecond. */
  const insertRows = (owner: TestReseller, inst: TestInstitute) =>
    withAdmin(result.db, mkAdminCtx('test:billing-list-paging'), async (tx: DrizzleDB) => {
      const resellerId = owner.resellerId;
      const tenantId = inst.tenantId;
      const fourIds = () => Array.from({ length: 4 }, () => randomUUID()).sort();

      const planIds = fourIds();
      await tx.insert(plans).values(
        planIds.map((id, i) => ({
          id,
          resellerId,
          name: { en: `Paging ${i}` },
          code: `paging-${randomUUID().slice(0, 8)}`,
          status: 'ACTIVE' as const,
          interval: 'MONTHLY' as const,
          amount: 99_900n,
          createdAt: at(MICROS[i]),
          ...BY,
        })),
      );
      const subscriptionIds = fourIds();
      const now = Date.now();
      await tx.insert(subscriptions).values(
        subscriptionIds.map((id, i) => ({
          id,
          tenantId,
          resellerId,
          planId: planIds[0],
          status: 'EXPIRED' as const,
          currentPeriodStart: new Date(now - 40 * DAY),
          currentPeriodEnd: new Date(now - 10 * DAY),
          endedAt: new Date(now - 10 * DAY),
          graceHandledAt: new Date(now - 9 * DAY),
          createdAt: at(MICROS[i]),
          ...BY,
        })),
      );
      const invoiceIds = fourIds();
      await tx.insert(invoices).values(
        invoiceIds.map((id, i) => ({
          id,
          tenantId,
          subscriptionId: subscriptionIds[0],
          resellerId,
          invoiceNumber: `INV-${randomUUID().slice(0, 12)}`,
          status: 'SENT' as const,
          subtotalAmount: 99_900n,
          taxAmount: 17_982n,
          totalAmount: 117_882n,
          paidAmount: 0n,
          issuedAt: new Date(now),
          dueAt: new Date(now + 15 * DAY),
          createdAt: at(MICROS[i]),
          ...BY,
        })),
      );
      const paymentIds = fourIds();
      await tx.insert(payments).values(
        paymentIds.map((id, i) => ({
          id,
          invoiceId: invoiceIds[0],
          tenantId,
          resellerId,
          status: 'SUCCEEDED' as const,
          method: 'UPI_P2P' as const,
          amountPaise: 1_000n,
          utrNumber: `${Date.now()}${i}${Math.floor(Math.random() * 1e4)}`.slice(0, 16),
          verificationStatus: 'PENDING_VERIFICATION' as const,
          verificationDeadline: new Date(now + DAY),
          paidAt: new Date(now),
          createdAt: at(MICROS[i]),
          ...BY,
        })),
      );
      return {
        plans: planIds,
        subscriptions: subscriptionIds,
        invoices: invoiceIds,
        payments: paymentIds,
      };
    });

  beforeAll(async () => {
    // BillingModule is imported only when EE is on, and its CryptoService needs the key.
    process.env.ROVIQ_EE = 'true';
    process.env.BILLING_ENCRYPTION_KEY =
      process.env.BILLING_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        { provide: StorageClient, useValue: new FakeStorageClient() },
        {
          provide: PaymentGatewayFactory,
          useValue: {
            create: async (): Promise<never> => {
              throw new Error('No payment gateway may be reached');
            },
          },
        },
        {
          provide: 'JETSTREAM_CLIENT',
          useValue: {
            emit: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }),
            send: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }),
            connect: async () => undefined,
            close: async () => undefined,
          },
        },
      ],
    });
    reseller = await createTestReseller(result.db);
    other = await createTestReseller(result.db);
    institute = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    otherInstitute = await createTestInstitute(result.db, { resellerId: other.resellerId });
    sibling = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    mine = await insertRows(reseller, institute);
    theirs = await insertRows(other, otherInstitute);
  });

  afterAll(async () => {
    await result?.close();
  });

  const lists = Object.keys(LISTS) as List[];

  it.each(lists)('%s returns every row once, newest first, one row a page', async (list) => {
    const seen: string[] = [];
    let after: string | null = null;
    for (let n = 0; n < 6; n++) {
      const res = await page(list, after);
      expect(res.errors).toBeUndefined();
      const rows = res.data?.[list] ?? [];
      if (rows.length === 0) break;
      seen.push(...rows.map((row) => row.id));
      after = rows[rows.length - 1].id;
    }
    expect(seen).toEqual(expectedOf(list));
  });

  it.each(lists)(
    '%s refuses an after that is not an id, no row, or a row of someone else alike',
    async (list) => {
      for (const after of ['not-an-id', randomUUID(), foreignRowOf(list)]) {
        const res = await page(list, after);
        expect(res.errors?.[0]?.extensions?.code).toBe('VALIDATION_FAILED');
      }
    },
  );

  it.each([
    ['myInvoices', () => mine.invoices[0]],
    ['myPaymentHistory', () => mine.payments[0]],
  ] as const)(
    '%s answers a row of a sibling institute as after exactly like an id of no row',
    async (list, rowId) => {
      const answer = async (after: string) => {
        const res = await page(list, after, instituteToken(sibling));
        return {
          data: res.data,
          errors: res.errors?.map((e) => ({
            message: e.message,
            code: e.extensions?.code,
            path: e.path,
          })),
        };
      };
      const fromSibling = await answer(rowId());
      const unknown = await answer(randomUUID());

      expect(fromSibling.errors?.[0]?.code).toBe('VALIDATION_FAILED');
      expect(fromSibling).toEqual(unknown);
      const text = JSON.stringify(fromSibling);
      expect(text).not.toContain(rowId());
      expect(text).not.toContain(institute.tenantId);
    },
  );
});
