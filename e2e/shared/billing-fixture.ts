import { createHmac, randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { E2E_USERS, SEED } from './seed-fixtures';

/**
 * The seed has no billing rows, so the billing UI specs make sure the first institute has
 * a live subscription and one invoice. Safe to call repeatedly: it reuses what exists.
 */

const API_URL =
  process.env.API_URL || `http://localhost:${process.env.E2E_API_PORT ?? '3004'}/api/graphql`;

export interface BillingFixture {
  subscriptionId: string;
  invoiceId: string;
  invoiceNumber: string;
}

interface GraphqlBody<TData> {
  data?: TData;
  errors?: Array<{ message: string }>;
}

export async function ensureBillingFixture(request: APIRequestContext): Promise<BillingFixture> {
  const tenantId = SEED.INSTITUTE_1.id;

  const call = async <TData>(
    query: string,
    variables: Record<string, unknown>,
    token?: string,
  ): Promise<TData> => {
    const res = await request.post(API_URL, {
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      data: { query, variables },
    });
    const body: GraphqlBody<TData> = await res.json();
    if (body.errors?.length || !body.data) {
      throw new Error(`Billing fixture call failed: ${JSON.stringify(body.errors ?? body)}`);
    }
    return body.data;
  };

  const login = await call<{ resellerLogin: { accessToken: string } }>(
    `mutation($username: String!, $password: String!) {
      resellerLogin(username: $username, password: $password) { accessToken }
    }`,
    { username: E2E_USERS.RESELLER.username, password: E2E_USERS.RESELLER.password },
  );
  const token = login.resellerLogin.accessToken;

  const findLiveSubscription = async () => {
    const subs = await call<{
      subscriptions: Array<{ id: string; status: string; tenantId: string }>;
    }>('query { subscriptions(first: 100) { id status tenantId } }', {}, token);
    return subs.subscriptions.find(
      (s) => s.tenantId === tenantId && s.status !== 'CANCELLED' && s.status !== 'EXPIRED',
    )?.id;
  };
  let subscriptionId = await findLiveSubscription();

  if (!subscriptionId) {
    const suffix = randomUUID().slice(0, 8);
    const plan = await call<{ createSubscriptionPlan: { id: string } }>(
      'mutation($input: CreatePlanInput!) { createSubscriptionPlan(input: $input) { id } }',
      {
        input: {
          name: { en: `E2E Billing Plan ${suffix}` },
          description: { en: 'Created by the billing UI specs' },
          amount: '100000',
          currency: 'INR',
          interval: 'MONTHLY',
          entitlements: {
            maxStudents: 50,
            maxStaff: 5,
            maxStorageMb: 512,
            auditLogRetentionDays: 30,
            features: [],
          },
          code: `E2EUI-${suffix.toUpperCase()}`,
        },
      },
      token,
    );
    try {
      const assigned = await call<{
        assignPlanToInstitute: { subscription: { id: string } };
      }>(
        'mutation($input: AssignPlanInput!) { assignPlanToInstitute(input: $input) { subscription { id } } }',
        { input: { tenantId, planId: plan.createSubscriptionPlan.id } },
        token,
      );
      subscriptionId = assigned.assignPlanToInstitute.subscription.id;
    } catch (err) {
      // Spec files set up in parallel workers: another one may have assigned a plan first.
      subscriptionId = await findLiveSubscription();
      if (!subscriptionId) throw err;
    }
  }

  const invoices = await call<{
    invoices: Array<{ id: string; invoiceNumber: string; tenantId: string }>;
  }>('query { invoices(first: 100) { id invoiceNumber tenantId } }', {}, token);
  const existing = invoices.invoices.find((i) => i.tenantId === tenantId);
  if (existing) {
    return { subscriptionId, invoiceId: existing.id, invoiceNumber: existing.invoiceNumber };
  }

  const created = await call<{ generateInvoice: { id: string; invoiceNumber: string } }>(
    'mutation($input: GenerateInvoiceInput!) { generateInvoice(input: $input) { id invoiceNumber } }',
    { input: { tenantId, subscriptionId } },
    token,
  );
  return {
    subscriptionId,
    invoiceId: created.generateInvoice.id,
    invoiceNumber: created.generateInvoice.invoiceNumber,
  };
}

/** The fixture's invoice, fully paid in cash, so a refund can be issued on it. */
export async function createPaidInvoice(
  request: APIRequestContext,
  fixture: BillingFixture,
): Promise<{ invoiceId: string; invoiceNumber: string }> {
  const call = async <TData>(
    query: string,
    variables: Record<string, unknown>,
    token?: string,
  ): Promise<TData> => {
    const res = await request.post(API_URL, {
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      data: { query, variables },
    });
    const body: GraphqlBody<TData> = await res.json();
    if (body.errors?.length || !body.data) {
      throw new Error(`Billing fixture call failed: ${JSON.stringify(body.errors ?? body)}`);
    }
    return body.data;
  };

  const login = await call<{ resellerLogin: { accessToken: string } }>(
    `mutation($username: String!, $password: String!) {
      resellerLogin(username: $username, password: $password) { accessToken }
    }`,
    { username: E2E_USERS.RESELLER.username, password: E2E_USERS.RESELLER.password },
  );
  const token = login.resellerLogin.accessToken;

  // A subscription has one live invoice per period, so the fixture's own invoice is the one paid.
  const listed = await call<{
    invoices: Array<{
      id: string;
      status: string;
      totalAmount: string | number;
      paidAmount: string | number;
    }>;
  }>('query { invoices(first: 100) { id status totalAmount paidAmount } }', {}, token);
  const invoice = listed.invoices.find((i) => i.id === fixture.invoiceId);
  if (!invoice) throw new Error(`Billing fixture invoice ${fixture.invoiceId} is not listed`);
  const due = BigInt(invoice.totalAmount) - BigInt(invoice.paidAmount);
  if (due > 0n) {
    await call(
      'mutation($invoiceId: ID!, $input: ManualPaymentInput!) { recordManualPayment(invoiceId: $invoiceId, input: $input) { id } }',
      { invoiceId: fixture.invoiceId, input: { method: 'CASH', amountPaise: String(due) } },
      token,
    );
  }
  return { invoiceId: fixture.invoiceId, invoiceNumber: fixture.invoiceNumber };
}

/**
 * An online payment of the second institute, open at the provider stub of the e2e gateway
 * (docker/e2e-payment-provider-stub.cjs), on a Razorpay config of its own. `complete` pays and
 * refunds it, so nothing stays pending and the billing period can be billed again.
 */
export async function openGatewayPayment(request: APIRequestContext) {
  const keySecret = 'e2e-stub-secret';
  const tenantId = SEED.INSTITUTE_2.id;

  const call = async <TData>(
    query: string,
    variables: Record<string, unknown>,
    token?: string,
  ): Promise<TData> => {
    const res = await request.post(API_URL, {
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      data: { query, variables },
    });
    const body: GraphqlBody<TData> = await res.json();
    if (body.errors?.length || !body.data) {
      throw new Error(`Gateway payment call failed: ${JSON.stringify(body.errors ?? body)}`);
    }
    return body.data;
  };

  const { resellerLogin } = await call<{ resellerLogin: { accessToken: string } }>(
    `mutation($username: String!, $password: String!) {
      resellerLogin(username: $username, password: $password) { accessToken }
    }`,
    E2E_USERS.RESELLER,
  );
  const resellerToken = resellerLogin.accessToken;
  const { instituteLogin } = await call<{
    instituteLogin: {
      selectionToken: string;
      memberships: { membershipId: string; tenantId: string }[];
    };
  }>(
    `mutation($username: String!, $password: String!) {
      instituteLogin(username: $username, password: $password) {
        selectionToken
        memberships { membershipId tenantId }
      }
    }`,
    E2E_USERS.INSTITUTE_ADMIN,
  );
  const { selectInstitute } = await call<{ selectInstitute: { accessToken: string } }>(
    `mutation($selectionToken: String!, $membershipId: String!) {
      selectInstitute(selectionToken: $selectionToken, membershipId: $membershipId) { accessToken }
    }`,
    {
      selectionToken: instituteLogin.selectionToken,
      membershipId: instituteLogin.memberships.find((m) => m.tenantId === tenantId)?.membershipId,
    },
  );
  const payerToken = selectInstitute.accessToken;

  const invoiceId = await payableInvoiceOf(call, tenantId, resellerToken);
  const { createGatewayConfig } = await call<{ createGatewayConfig: { id: string } }>(
    'mutation($input: CreateGatewayConfigInput!) { createGatewayConfig(input: $input) { id } }',
    {
      input: {
        provider: 'RAZORPAY',
        displayName: 'E2E stub gateway',
        credentials: {
          RAZORPAY_KEY_ID: 'rzp_test_e2e_stub',
          RAZORPAY_KEY_SECRET: keySecret,
          RAZORPAY_WEBHOOK_SECRET: 'e2e-stub-webhook',
        },
        isDefault: true,
        testMode: true,
      },
    },
    resellerToken,
  );
  const { initiatePayment } = await call<{
    initiatePayment: { paymentId: string; gatewayOrderId: string };
  }>(
    'mutation($invoiceId: ID!) { initiatePayment(invoiceId: $invoiceId) { paymentId gatewayOrderId } }',
    { invoiceId },
    payerToken,
  );

  return {
    configId: createGatewayConfig.id,
    complete: async () => {
      const gatewayPaymentId = `pay_${randomUUID().slice(0, 8)}`;
      const signature = createHmac('sha256', keySecret)
        .update(`${initiatePayment.gatewayOrderId}|${gatewayPaymentId}`)
        .digest('hex');
      const { verifyPayment } = await call<{ verifyPayment: { id: string; amountPaise: string } }>(
        'mutation($input: VerifyPaymentGqlInput!) { verifyPayment(input: $input) { id amountPaise } }',
        {
          input: { gatewayOrderId: initiatePayment.gatewayOrderId, gatewayPaymentId, signature },
        },
        payerToken,
      );
      await call(
        'mutation($paymentId: ID!, $input: RefundInput!) { issueRefund(paymentId: $paymentId, input: $input) { id } }',
        {
          paymentId: verifyPayment.id,
          input: { amountPaise: String(verifyPayment.amountPaise), reason: 'e2e cleanup' },
        },
        resellerToken,
      );
    },
  };
}

type ApiCall = <TData>(
  query: string,
  variables: Record<string, unknown>,
  token?: string,
) => Promise<TData>;

async function payableInvoiceOf(call: ApiCall, tenantId: string, token: string): Promise<string> {
  const { invoices } = await call<{ invoices: { id: string; status: string }[] }>(
    'query($instituteId: ID) { invoices(instituteId: $instituteId, first: 100) { id status } }',
    { instituteId: tenantId },
    token,
  );
  const payable = invoices.find((i) => ['SENT', 'PARTIALLY_PAID', 'OVERDUE'].includes(i.status));
  if (payable) return payable.id;

  const { subscriptions } = await call<{
    subscriptions: { id: string; status: string; tenantId: string }[];
  }>('query { subscriptions(first: 100) { id status tenantId } }', {}, token);
  const live = subscriptions.find(
    (s) => s.tenantId === tenantId && s.status !== 'CANCELLED' && s.status !== 'EXPIRED',
  );
  if (live) {
    const { generateInvoice } = await call<{ generateInvoice: { id: string } }>(
      'mutation($input: GenerateInvoiceInput!) { generateInvoice(input: $input) { id } }',
      { input: { tenantId, subscriptionId: live.id } },
      token,
    );
    return generateInvoice.id;
  }

  const suffix = randomUUID().slice(0, 8);
  const { createSubscriptionPlan } = await call<{ createSubscriptionPlan: { id: string } }>(
    'mutation($input: CreatePlanInput!) { createSubscriptionPlan(input: $input) { id } }',
    {
      input: {
        name: { en: `E2E Gateway Plan ${suffix}` },
        amount: '100000',
        currency: 'INR',
        interval: 'MONTHLY',
        entitlements: {
          maxStudents: 50,
          maxStaff: 5,
          maxStorageMb: 512,
          auditLogRetentionDays: 30,
          features: [],
        },
        code: `E2EGW-${suffix.toUpperCase()}`,
      },
    },
    token,
  );
  // Assigning a paid plan bills its first period.
  await call(
    'mutation($input: AssignPlanInput!) { assignPlanToInstitute(input: $input) { subscription { id } } }',
    { input: { tenantId, planId: createSubscriptionPlan.id } },
    token,
  );
  return payableInvoiceOf(call, tenantId, token);
}
