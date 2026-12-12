/**
 * #698: a test institute (`institutes.is_demo`: the sandbox, the demo institute) is never billed.
 * A reseller may give it a free plan, so paid features can be tried, but a paid plan, a change to
 * one and an invoice are refused with nothing written; a real institute is billed as before.
 * The daily renewal run is covered in `billing-activities.integration.spec.ts`.
 */
import { randomUUID } from 'node:crypto';
import { ErrorCode } from '@roviq/common-types';
import { type DrizzleDB, institutes, mkAdminCtx, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import { invoices, plans, subscriptions } from '@roviq/ee-database';
import {
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app/app.module.ts';

const ORIGIN = 'test:billing-test-institute';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const DAY = 86_400_000;

const ASSIGN = /* GraphQL */ `
  mutation ($tenantId: ID!, $planId: ID!) {
    assignPlanToInstitute(input: { tenantId: $tenantId, planId: $planId }) {
      subscription {
        id
        status
      }
    }
  }
`;
const CHANGE = /* GraphQL */ `
  mutation ($subscriptionId: ID!, $newPlanId: ID!) {
    changePlan(input: { subscriptionId: $subscriptionId, newPlanId: $newPlanId }) {
      id
    }
  }
`;
const GENERATE_INVOICE = /* GraphQL */ `
  mutation ($tenantId: ID!, $subscriptionId: ID!) {
    generateInvoice(input: { tenantId: $tenantId, subscriptionId: $subscriptionId }) {
      id
    }
  }
`;

describe('a test institute is never billed (#698)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let token: string;
  let paidPlanId: string;
  let freePlanId: string;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  async function institute(test: boolean): Promise<TestInstitute> {
    const created = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    if (test) {
      await asAdmin((tx) =>
        tx
          .update(institutes)
          .set({ isDemo: true, updatedBy: SYSTEM_USER_ID })
          .where(eq(institutes.id, created.tenantId)),
      );
    }
    return created;
  }

  const addPlan = (amount: bigint) =>
    asAdmin(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values({
          resellerId: reseller.resellerId,
          name: { en: amount > 0n ? 'Paid' : 'Free' },
          code: `plan-${randomUUID().slice(0, 8)}`,
          status: 'ACTIVE',
          interval: 'MONTHLY',
          amount,
          ...BY,
        })
        .returning({ id: plans.id });
      return plan.id;
    });

  const billingRows = (tenantId: string) =>
    asAdmin(async (tx) => ({
      subscriptions: await tx
        .select({ id: subscriptions.id, planId: subscriptions.planId })
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantId)),
      invoices: await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(eq(invoices.tenantId, tenantId)),
    }));

  const assign = (tenantId: string, planId: string) =>
    gqlRequest<{ assignPlanToInstitute: { subscription: { id: string; status: string } } }>(
      result.httpServer,
      { query: ASSIGN, variables: { tenantId, planId }, token },
    );

  beforeAll(async () => {
    process.env.ROVIQ_EE = 'true';
    process.env.BILLING_ENCRYPTION_KEY =
      process.env.BILLING_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    result = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(result.db);
    token = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
    paidPlanId = await addPlan(99_900n);
    freePlanId = await addPlan(0n);
  });

  afterAll(async () => {
    await result?.close();
  });

  it('should refuse a paid plan for a test institute and write nothing', async () => {
    const test = await institute(true);

    const res = await assign(test.tenantId, paidPlanId);

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.TEST_INSTITUTE_NOT_BILLED);
    expect(await billingRows(test.tenantId)).toEqual({ subscriptions: [], invoices: [] });
  });

  it('should give a test institute a free plan, with no invoice', async () => {
    const test = await institute(true);

    const res = await assign(test.tenantId, freePlanId);

    expect(res.errors).toBeUndefined();
    expect(res.data?.assignPlanToInstitute.subscription.status).toBe('ACTIVE');
    const rows = await billingRows(test.tenantId);
    expect(rows.subscriptions).toEqual([{ id: expect.any(String), planId: freePlanId }]);
    expect(rows.invoices).toEqual([]);
  });

  it('should refuse a change from a free to a paid plan for a test institute', async () => {
    const test = await institute(true);
    const assigned = await assign(test.tenantId, freePlanId);
    const subscriptionId = assigned.data?.assignPlanToInstitute.subscription.id;

    const res = await gqlRequest(result.httpServer, {
      query: CHANGE,
      variables: { subscriptionId, newPlanId: paidPlanId },
      token,
    });

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.TEST_INSTITUTE_NOT_BILLED);
    const rows = await billingRows(test.tenantId);
    expect(rows.subscriptions).toEqual([{ id: subscriptionId, planId: freePlanId }]);
    expect(rows.invoices).toEqual([]);
  });

  it('should refuse an invoice for a test institute, even on a paid subscription it was given', async () => {
    const test = await institute(true);
    const subscriptionId = await asAdmin(async (tx) => {
      const [row] = await tx
        .insert(subscriptions)
        .values({
          tenantId: test.tenantId,
          resellerId: reseller.resellerId,
          planId: paidPlanId,
          status: 'ACTIVE',
          currentPeriodStart: new Date(Date.now() - 5 * DAY),
          currentPeriodEnd: new Date(Date.now() + 25 * DAY),
          ...BY,
        })
        .returning({ id: subscriptions.id });
      return row.id;
    });

    const res = await gqlRequest(result.httpServer, {
      query: GENERATE_INVOICE,
      variables: { tenantId: test.tenantId, subscriptionId },
      token,
    });

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.TEST_INSTITUTE_NOT_BILLED);
    expect((await billingRows(test.tenantId)).invoices).toEqual([]);
  });

  it('should still bill a real institute its paid plan', async () => {
    const real = await institute(false);

    const res = await assign(real.tenantId, paidPlanId);

    expect(res.errors).toBeUndefined();
    const rows = await billingRows(real.tenantId);
    expect(rows.subscriptions).toHaveLength(1);
    expect(rows.invoices).toHaveLength(1);
  });
});
