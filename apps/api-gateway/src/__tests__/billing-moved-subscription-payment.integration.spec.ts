/**
 * An institute pays online for a subscription that moved to the built-in reseller when its reseller was
 * deleted. The order goes to the built-in reseller's active gateway, never to the deleted reseller's
 * switched-off one; without an active gateway of the built-in reseller the institute is told online payment
 * is not set up.
 *
 * The real `PaymentGatewayFactory` reads the stored gateway configs; only the order request to
 * the provider is replaced, so no network call leaves the test.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { ResellerStatus } from '@roviq/common-types';
import {
  institutes,
  mkAdminCtx,
  ROVIQ_DIRECT_RESELLER_ID,
  resellers,
  withAdmin,
} from '@roviq/database';
import {
  gatewayConfigs,
  invoices,
  payments,
  plans,
  resellerInvoiceSequences,
  subscriptions,
} from '@roviq/ee-database';
import { CryptoService, type PaymentGateway, PaymentGatewayFactory } from '@roviq/ee-payments';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBillingActivities } from '../../../../ee/apps/api-gateway/src/billing/workflows/billing.activities.ts';
import { AppModule } from '../app/app.module.ts';

const ORIGIN = 'test:billing-moved-subscription-payment';
const DAY = 86_400_000;

const INITIATE = /* GraphQL */ `
  mutation InitiatePayment($invoiceId: ID!) {
    initiatePayment(invoiceId: $invoiceId) { gatewayOrderId gatewayProvider }
  }
`;

describe('Online payment for a subscription moved to the built-in reseller', () => {
  let result: IntegrationAppResult;
  let deletedReseller: TestReseller;
  let institute: TestInstitute;
  let token: string;
  let subscriptionId: string;
  let invoiceId: string;
  let directConfigId: string | undefined;
  /** Every reseller id the factory was asked for a gateway, in order. */
  const gatewayAskedFor: (string | undefined)[] = [];
  /** Order requests sent to a provider, by the adapter that would have sent them. */
  const ordersSent: string[] = [];

  async function paymentsOfInvoice() {
    return withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({
          resellerId: payments.resellerId,
          status: payments.status,
          gatewayProvider: payments.gatewayProvider,
          gatewayOrderId: payments.gatewayOrderId,
        })
        .from(payments)
        .where(eq(payments.invoiceId, invoiceId)),
    );
  }

  beforeAll(async () => {
    process.env.ROVIQ_EE = 'true';
    process.env.BILLING_ENCRYPTION_KEY =
      process.env.BILLING_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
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

    deletedReseller = await createTestReseller(result.db);
    institute = await createTestInstitute(result.db, { resellerId: deletedReseller.resellerId });
    const crypto = result.app.get(CryptoService);
    const by = { createdBy: deletedReseller.userId, updatedBy: deletedReseller.userId };

    await withAdmin(result.db, mkAdminCtx(ORIGIN), async (tx) => {
      // The gateway needs the payer's phone and email on every order.
      await tx
        .update(institutes)
        .set({
          contact: {
            phones: [
              {
                countryCode: '+91',
                number: '9000000002',
                isPrimary: true,
                isWhatsappEnabled: false,
                label: 'Office',
              },
            ],
            emails: [{ address: 'accounts@moved.test', isPrimary: true, label: 'Accounts' }],
          },
        })
        .where(eq(institutes.id, institute.tenantId));
      await tx.insert(gatewayConfigs).values({
        resellerId: deletedReseller.resellerId,
        provider: 'CASHFREE',
        isDefault: true,
        credentials: crypto.encrypt({
          CASHFREE_CLIENT_ID: 'never-used',
          CASHFREE_CLIENT_SECRET: 'never-used',
        }),
        ...by,
      });
      const [plan] = await tx
        .insert(plans)
        .values({
          resellerId: deletedReseller.resellerId,
          name: { en: 'Moved plan' },
          code: `moved-${randomUUID().slice(0, 8)}`,
          interval: 'MONTHLY',
          amount: 99_900n,
          ...by,
        })
        .returning({ id: plans.id });
      const [sub] = await tx
        .insert(subscriptions)
        .values({
          tenantId: institute.tenantId,
          resellerId: deletedReseller.resellerId,
          planId: plan.id,
          currentPeriodStart: new Date(Date.now() - 5 * DAY),
          currentPeriodEnd: new Date(Date.now() + 25 * DAY),
          gatewaySubscriptionId: `sub_${randomUUID()}`,
          gatewayProvider: 'CASHFREE',
          ...by,
        })
        .returning({ id: subscriptions.id });
      subscriptionId = sub.id;
      // What `adminDeleteReseller` leaves behind: the institute is the built-in reseller's.
      await tx
        .update(resellers)
        .set({ status: ResellerStatus.DELETED, deletedAt: new Date() })
        .where(eq(resellers.id, deletedReseller.resellerId));
      await tx
        .update(institutes)
        .set({ resellerId: ROVIQ_DIRECT_RESELLER_ID })
        .where(eq(institutes.id, institute.tenantId));
    });

    await createBillingActivities(result.db, { emit: vi.fn() }).cleanupResellerDeletion(
      deletedReseller.resellerId,
    );

    // A renewal invoice of the moved subscription, as the renewal sweep writes it.
    const [invoice] = await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .insert(invoices)
        .values({
          tenantId: institute.tenantId,
          subscriptionId,
          resellerId: ROVIQ_DIRECT_RESELLER_ID,
          invoiceNumber: `MOVED-${randomUUID().slice(0, 12)}`,
          status: 'SENT',
          subtotalAmount: 99_900n,
          taxAmount: 17_982n,
          totalAmount: 117_882n,
          paidAmount: 0n,
          issuedAt: new Date(),
          dueAt: new Date(Date.now() + 15 * DAY),
          createdBy: deletedReseller.userId,
          updatedBy: deletedReseller.userId,
        })
        .returning({ id: invoices.id }),
    );
    invoiceId = invoice.id;

    // A token issued after the move names the institute's reseller now: the built-in one.
    token = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      resellerId: ROVIQ_DIRECT_RESELLER_ID,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });
  });

  // The real factory picks the config; the adapter it builds sends no request. Installed per
  // test: the integration project restores every spy before each test.
  beforeEach(() => {
    gatewayAskedFor.length = 0;
    ordersSent.length = 0;
    const factory = result.app.get(PaymentGatewayFactory);
    const realCreate = factory.create.bind(factory);
    vi.spyOn(factory, 'create').mockImplementation(async (resellerId, provider) => {
      gatewayAskedFor.push(resellerId);
      const adapter: PaymentGateway = await realCreate(resellerId, provider);
      vi.spyOn(adapter, 'createOrder').mockImplementation(async () => {
        ordersSent.push(adapter.constructor.name);
        return {
          gatewayOrderId: `order_${randomUUID()}`,
          gatewayProvider: adapter.constructor.name === 'RazorpayAdapter' ? 'RAZORPAY' : 'CASHFREE',
          checkoutPayload: {},
        };
      });
      return adapter;
    });
  });

  afterAll(async () => {
    if (result) {
      await withAdmin(result.db, mkAdminCtx(ORIGIN), async (tx) => {
        if (directConfigId) {
          await tx.delete(gatewayConfigs).where(eq(gatewayConfigs.id, directConfigId));
        }
        if (institute) {
          await tx.delete(payments).where(eq(payments.tenantId, institute.tenantId));
          await tx.delete(invoices).where(eq(invoices.tenantId, institute.tenantId));
          await tx.delete(subscriptions).where(eq(subscriptions.tenantId, institute.tenantId));
        }
        if (deletedReseller) {
          await tx
            .delete(gatewayConfigs)
            .where(eq(gatewayConfigs.resellerId, deletedReseller.resellerId));
          await tx.delete(plans).where(eq(plans.resellerId, deletedReseller.resellerId));
          await tx
            .delete(resellerInvoiceSequences)
            .where(eq(resellerInvoiceSequences.resellerId, deletedReseller.resellerId));
        }
      });
      if (institute) await cleanupTestInstitute(result.db, institute);
      if (deletedReseller) await cleanupTestReseller(result.db, deletedReseller);
    }
    await result?.close();
  });

  it('should clear the moved subscription of the deleted reseller’s gateway', async () => {
    const [row] = await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({
          resellerId: subscriptions.resellerId,
          gatewaySubscriptionId: subscriptions.gatewaySubscriptionId,
          gatewayProvider: subscriptions.gatewayProvider,
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId)),
    );
    expect(row).toEqual({
      resellerId: ROVIQ_DIRECT_RESELLER_ID,
      gatewaySubscriptionId: null,
      gatewayProvider: null,
    });
  });

  it('should answer PAYMENT_GATEWAY_NOT_CONFIGURED when the built-in reseller has no active gateway', async () => {
    const res = await gqlRequest(result.httpServer, {
      query: INITIATE,
      variables: { invoiceId },
      token,
    });

    expect(res.errors?.[0]?.extensions?.code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    expect(gatewayAskedFor).toEqual([ROVIQ_DIRECT_RESELLER_ID]);
    expect(ordersSent).toEqual([]);
    expect(await paymentsOfInvoice()).toEqual([]);
  });

  it('should send the order to the built-in reseller’s active gateway', async () => {
    const crypto = result.app.get(CryptoService);
    const [config] = await withAdmin(result.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .insert(gatewayConfigs)
        .values({
          resellerId: ROVIQ_DIRECT_RESELLER_ID,
          provider: 'RAZORPAY',
          isDefault: true,
          credentials: crypto.encrypt({
            RAZORPAY_KEY_ID: 'never-used',
            RAZORPAY_KEY_SECRET: 'never-used',
            RAZORPAY_WEBHOOK_SECRET: 'never-used',
          }),
          createdBy: deletedReseller.userId,
          updatedBy: deletedReseller.userId,
        })
        .returning({ id: gatewayConfigs.id }),
    );
    directConfigId = config.id;

    const res = await gqlRequest<{
      initiatePayment: { gatewayOrderId: string; gatewayProvider: string };
    }>(result.httpServer, { query: INITIATE, variables: { invoiceId }, token });

    expect(res.errors).toBeUndefined();
    expect(gatewayAskedFor).toEqual([ROVIQ_DIRECT_RESELLER_ID]);
    expect(ordersSent).toEqual(['RazorpayAdapter']);
    const orderId = res.data?.initiatePayment.gatewayOrderId;
    assert(orderId);
    expect(await paymentsOfInvoice()).toEqual([
      {
        resellerId: ROVIQ_DIRECT_RESELLER_ID,
        status: 'PENDING',
        gatewayProvider: 'RAZORPAY',
        gatewayOrderId: orderId,
      },
    ]);
  });
});
