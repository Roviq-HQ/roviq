/**
 * Billing's suspension of an institute (ROV-369): the grace after the last subscription ends,
 * cancels asked for at period end, which subscription a payment restores, and that billing lifts
 * only a suspension it set itself.
 *
 * The lapse sweep reads every institute's subscriptions. Fixtures backdate only their own rows,
 * and a sweep acts on a row whose grace ended at least 30 days ago, so rows other specs write
 * now are not touched.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { institutes, mkAdminCtx, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import {
  invoices,
  payments,
  plans,
  resellerInvoiceSequences,
  subscriptions,
} from '@roviq/ee-database';
import { SubscriptionLapseService } from '@roviq/ee-gateway';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { SEED_IDS } from '../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../app/app.module.ts';
import { InstituteService } from '../institute/management/institute.service.ts';

const ORIGIN = 'test:billing-suspension';
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

type SubscriptionValues = Partial<typeof subscriptions.$inferInsert>;

describe('Billing suspension of an institute (integration)', () => {
  let result: IntegrationAppResult;
  let reseller: TestReseller;
  let resellerToken: string;
  let platformToken: string;
  let planId: string;
  let lapse: SubscriptionLapseService;
  let instituteService: InstituteService;
  const created: TestInstitute[] = [];

  const admin = <T>(fn: Parameters<typeof withAdmin<T>>[2]) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  async function newInstitute(): Promise<string> {
    const institute = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    created.push(institute);
    return institute.tenantId;
  }

  async function addSubscription(tenantId: string, values: SubscriptionValues): Promise<string> {
    const [row] = await admin((tx) =>
      tx
        .insert(subscriptions)
        .values({
          tenantId,
          planId,
          resellerId: reseller.resellerId,
          currentPeriodStart: daysAgo(5),
          currentPeriodEnd: new Date(Date.now() + 25 * DAY),
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
          ...values,
        })
        .returning({ id: subscriptions.id }),
    );
    assert(row);
    return row.id;
  }

  async function addOverdueInvoice(tenantId: string, subscriptionId: string) {
    const [row] = await admin((tx) =>
      tx
        .insert(invoices)
        .values({
          tenantId,
          subscriptionId,
          resellerId: reseller.resellerId,
          invoiceNumber: `INV-${randomUUID().slice(0, 12)}`,
          status: 'OVERDUE',
          subtotalAmount: 10_000n,
          taxAmount: 1_800n,
          totalAmount: 11_800n,
          paidAmount: 0n,
          issuedAt: daysAgo(20),
          dueAt: daysAgo(5),
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: invoices.id }),
    );
    assert(row);
    return row.id;
  }

  async function institute(id: string) {
    const [row] = await admin((tx) =>
      tx
        .select({ status: institutes.status, source: institutes.suspensionSource })
        .from(institutes)
        .where(eq(institutes.id, id)),
    );
    assert(row);
    return row;
  }

  async function subscription(id: string) {
    const [row] = await admin((tx) =>
      tx
        .select({
          status: subscriptions.status,
          endedAt: subscriptions.endedAt,
          graceHandledAt: subscriptions.graceHandledAt,
          graceWarnedAt: subscriptions.graceWarnedAt,
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, id)),
    );
    assert(row);
    return row;
  }

  /** Sweeps until nothing is left, so rows older specs left behind cannot hide this spec's. */
  /** The daily workflow's three steps, in its order. */
  async function sweep() {
    await lapse.endScheduledCancellations();
    await lapse.suspendLapsedInstitutes();
    await lapse.liftCoveredSuspensions();
  }

  async function setInstitute(id: string, values: Partial<typeof institutes.$inferInsert>) {
    await admin((tx) => tx.update(institutes).set(values).where(eq(institutes.id, id)));
  }

  function activatedEvents(emit: MockInstance<EventBusService['emit']>, id: string) {
    return emit.mock.calls.filter(
      ([pattern, data]) =>
        pattern === EVENT_PATTERNS.INSTITUTE.activated &&
        (data as { instituteId?: string }).instituteId === id,
    );
  }

  function suspendedEvents(emit: MockInstance<EventBusService['emit']>, id: string) {
    return emit.mock.calls.filter(
      ([pattern, data]) =>
        pattern === EVENT_PATTERNS.INSTITUTE.suspended &&
        (data as { instituteId?: string }).instituteId === id,
    );
  }

  async function pay(invoiceId: string) {
    const res = await gqlRequest<{ recordManualPayment: { status: string } }>(result.httpServer, {
      query: /* GraphQL */ `
        mutation Pay($invoiceId: ID!, $input: ManualPaymentInput!) {
          recordManualPayment(invoiceId: $invoiceId, input: $input) { status }
        }
      `,
      variables: {
        invoiceId,
        input: { method: 'CASH', amountPaise: '11800', receiptNumber: `R-${randomUUID()}` },
      },
      token: resellerToken,
    });
    expect(res.errors).toBeUndefined();
    expect(res.data?.recordManualPayment.status).toBe('PAID');
  }

  /** Waits until billing has looked at lifting `id`'s suspension after an event. */
  async function liftChecked(
    lift: MockInstance<InstituteService['liftBillingSuspension']>,
    id: string,
  ) {
    await vi.waitFor(() => expect(lift).toHaveBeenCalledWith(id));
    await Promise.all(lift.mock.results.map((r) => r.value));
  }

  async function suspendAs(
    mutation: 'adminSuspendInstitute' | 'resellerSuspendInstitute',
    id: string,
  ) {
    const res = await gqlRequest(result.httpServer, {
      query: `mutation ($id: ID!) { ${mutation}(id: $id) { id status } }`,
      variables: { id },
      token: mutation === 'adminSuspendInstitute' ? platformToken : resellerToken,
    });
    expect(res.errors).toBeUndefined();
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
    lapse = result.app.get(SubscriptionLapseService, { strict: false });
    instituteService = result.app.get(InstituteService, { strict: false });

    reseller = await createTestReseller(result.db);
    resellerToken = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
    platformToken = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    const [plan] = await admin((tx) =>
      tx
        .insert(plans)
        .values({
          resellerId: reseller.resellerId,
          name: { en: 'Lapse plan' },
          code: `lapse-${randomUUID().slice(0, 8)}`,
          interval: 'MONTHLY',
          amount: 10_000n,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: plans.id }),
    );
    assert(plan);
    planId = plan.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (result) {
      const ids = created.map((i) => i.tenantId);
      if (ids.length > 0) {
        await admin(async (tx) => {
          const own = await tx
            .select({ id: invoices.id })
            .from(invoices)
            .where(inArray(invoices.tenantId, ids));
          if (own.length > 0) {
            await tx.delete(payments).where(
              inArray(
                payments.invoiceId,
                own.map((i) => i.id),
              ),
            );
            await tx.delete(invoices).where(
              inArray(
                invoices.id,
                own.map((i) => i.id),
              ),
            );
          }
          await tx.delete(subscriptions).where(inArray(subscriptions.tenantId, ids));
        });
        for (const i of created) await cleanupTestInstitute(result.db, i);
      }
      if (reseller) {
        await admin(async (tx) => {
          await tx
            .delete(resellerInvoiceSequences)
            .where(eq(resellerInvoiceSequences.resellerId, reseller.resellerId));
          await tx.delete(plans).where(eq(plans.resellerId, reseller.resellerId));
        });
        await cleanupTestReseller(result.db, reseller);
      }
    }
    await result?.close();
  });

  describe('the grace after the last subscription ended', () => {
    it('keeps an institute working when its subscription is cancelled now', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, {});

      const res = await gqlRequest<{ cancelSubscription: { status: string } }>(result.httpServer, {
        query: /* GraphQL */ `
          mutation Cancel($input: CancelSubscriptionInput!) {
            cancelSubscription(input: $input) { status }
          }
        `,
        variables: { input: { subscriptionId: subId } },
        token: resellerToken,
      });
      expect(res.errors).toBeUndefined();
      await sweep();

      const sub = await subscription(subId);
      expect(sub.status).toBe('CANCELLED');
      expect(sub.endedAt).not.toBeNull();
      expect(sub.graceHandledAt).toBeNull();
      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
    });

    it('suspends the institute once, as billing, when 30 days have passed', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await sweep();
      await sweep();

      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
      expect((await subscription(subId)).graceHandledAt).not.toBeNull();
      const events = suspendedEvents(emit, id);
      expect(events).toHaveLength(1);
      expect(events[0]?.[1]).toMatchObject({ scope: 'billing', previousStatus: 'ACTIVE' });
    });

    it('does not suspend before the 30 days have passed', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, { status: 'EXPIRED', endedAt: daysAgo(29) });

      await sweep();

      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
      expect((await subscription(subId)).graceHandledAt).toBeNull();
    });

    it('does not suspend an institute that has a live subscription again', async () => {
      const id = await newInstitute();
      const oldId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(40) });
      await addSubscription(id, { status: 'PAST_DUE' });

      await sweep();

      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
      expect((await subscription(oldId)).graceHandledAt).not.toBeNull();
    });

    it('leaves a suspension the platform lifted alone on the next run', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      await sweep();
      expect((await institute(id)).status).toBe('SUSPENDED');
      expect((await subscription(subId)).graceHandledAt).not.toBeNull();

      await setInstitute(id, { setupStatus: 'COMPLETED' });
      const res = await gqlRequest(result.httpServer, {
        query: 'mutation ($id: ID!) { adminActivateInstitute(id: $id) { id } }',
        variables: { id },
        token: platformToken,
      });
      expect(res.errors).toBeUndefined();
      await sweep();

      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
    });

    it('leaves an institute a person suspended as theirs, and looks again later', async () => {
      const id = await newInstitute();
      await suspendAs('adminSuspendInstitute', id);
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });

      await sweep();

      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'PLATFORM' });
      expect((await subscription(subId)).graceHandledAt).toBeNull();
    });

    it('suspends as billing once the reseller lifts its own suspension without a plan', async () => {
      const id = await newInstitute();
      await suspendAs('resellerSuspendInstitute', id);
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      await sweep();
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'RESELLER' });

      const res = await gqlRequest(result.httpServer, {
        query: 'mutation ($id: ID!) { resellerReactivateInstitute(id: $id) { id } }',
        variables: { id },
        token: resellerToken,
      });
      expect(res.errors).toBeUndefined();
      await sweep();

      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
      expect((await subscription(subId)).graceHandledAt).not.toBeNull();
    });

    it('leaves an INACTIVE institute alone and its subscription unhandled', async () => {
      const id = await newInstitute();
      await setInstitute(id, { status: 'INACTIVE' });
      const subId = await addSubscription(id, { status: 'EXPIRED', endedAt: daysAgo(31) });

      await sweep();

      expect(await institute(id)).toEqual({ status: 'INACTIVE', source: null });
      expect((await subscription(subId)).graceHandledAt).toBeNull();
    });

    it('runs the grace from the last end when the institute had several subscriptions', async () => {
      const id = await newInstitute();
      const firstId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      const laterId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(5) });

      await sweep();

      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
      expect((await subscription(firstId)).graceHandledAt).not.toBeNull();
      expect((await subscription(laterId)).graceHandledAt).toBeNull();
    });

    it('lifts its suspension at once when a plan arrives while it suspends', async () => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      const suspend = instituteService.suspendForBilling.bind(instituteService);
      let planArrived = false;
      // The sweep reaches other institutes too: only this one gets a plan meanwhile.
      vi.spyOn(instituteService, 'suspendForBilling').mockImplementation(async (tenantId) => {
        if (tenantId === id && !planArrived) {
          planArrived = true;
          await addSubscription(tenantId, {});
        }
        return suspend(tenantId);
      });

      await lapse.suspendLapsedInstitutes();

      expect(planArrived).toBe(true);
      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
    });
  });

  describe('the warning a week before the grace ends', () => {
    function warnings(emit: MockInstance<EventBusService['emit']>, tenantId: string) {
      return emit.mock.calls.filter(
        ([pattern, data]) =>
          pattern === EVENT_PATTERNS.BILLING.subscription.suspension_scheduled &&
          (data as { tenantId?: string }).tenantId === tenantId,
      );
    }

    it('tells an institute whose end time the database wrote itself, with microseconds', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(24) });
      await admin((tx) =>
        tx
          .update(subscriptions)
          .set({ endedAt: sql`${subscriptions.endedAt} + interval '456 microseconds'` })
          .where(eq(subscriptions.id, subId)),
      );
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.warnBeforeSuspension();

      expect(warnings(emit, id)).toHaveLength(1);
    });

    it('tells the institute once, with the day it will be suspended', async () => {
      const id = await newInstitute();
      const endedAt = daysAgo(24);
      const subId = await addSubscription(id, { status: 'CANCELLED', endedAt });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.warnBeforeSuspension();
      await lapse.warnBeforeSuspension();

      const sent = warnings(emit, id);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.[1]).toEqual({
        subscriptionId: subId,
        tenantId: id,
        resellerId: reseller.resellerId,
        suspendsAt: new Date(endedAt.getTime() + 30 * DAY).toISOString(),
      });
      expect((await subscription(subId)).graceWarnedAt).not.toBeNull();
      // The warning suspends nothing.
      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
    });

    it('says nothing while more than a week of the grace is left', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, { status: 'EXPIRED', endedAt: daysAgo(22) });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.warnBeforeSuspension();

      expect(warnings(emit, id)).toEqual([]);
      expect((await subscription(subId)).graceWarnedAt).toBeNull();
    });

    it('says nothing to an institute that has a plan again', async () => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(24) });
      await addSubscription(id, { status: 'ACTIVE' });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.warnBeforeSuspension();

      expect(warnings(emit, id)).toEqual([]);
    });

    it('says nothing for an end that a later end has replaced', async () => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(24) });
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(5) });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.warnBeforeSuspension();

      expect(warnings(emit, id)).toEqual([]);
    });
  });

  describe('the daily repair of a missed lift', () => {
    it('lifts a billing suspension whose institute is covered again, once', async () => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      await sweep();
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
      // Written straight to the table: no event reaches the listener.
      await addSubscription(id, {});
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await lapse.liftCoveredSuspensions();
      await lapse.liftCoveredSuspensions();

      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
      expect(activatedEvents(emit, id)).toHaveLength(1);
    });

    it('leaves a suspension a person set, even when the institute is covered', async () => {
      const id = await newInstitute();
      await suspendAs('adminSuspendInstitute', id);
      await addSubscription(id, {});

      await lapse.liftCoveredSuspensions();

      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'PLATFORM' });
    });
  });

  describe('a cancel asked for at period end', () => {
    it('keeps the subscription until its period ends', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, {
        cancelledAt: new Date(),
        currentPeriodEnd: new Date(Date.now() + 10 * DAY),
      });

      await sweep();

      expect((await subscription(subId)).status).toBe('ACTIVE');
      expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null });
    });

    it('ends a cancel with no period and no trial when it was asked for', async () => {
      const id = await newInstitute();
      const askedAt = daysAgo(40);
      const subId = await addSubscription(id, {
        cancelledAt: askedAt,
        currentPeriodStart: null,
        currentPeriodEnd: null,
      });

      await sweep();

      expect(await subscription(subId)).toMatchObject({ status: 'CANCELLED', endedAt: askedAt });
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
    });

    it('ends the subscription at its period end, and the grace runs from there', async () => {
      const recent = await newInstitute();
      const recentEnd = daysAgo(1);
      const recentSub = await addSubscription(recent, {
        cancelledAt: daysAgo(20),
        currentPeriodEnd: recentEnd,
      });
      const old = await newInstitute();
      const oldSub = await addSubscription(old, {
        cancelledAt: daysAgo(60),
        currentPeriodEnd: daysAgo(35),
      });

      await sweep();

      expect(await subscription(recentSub)).toMatchObject({
        status: 'CANCELLED',
        endedAt: recentEnd,
      });
      expect(await institute(recent)).toEqual({ status: 'ACTIVE', source: null });
      expect((await subscription(oldSub)).status).toBe('CANCELLED');
      expect(await institute(old)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
    });
  });

  describe('a payment', () => {
    it("restores the paid invoice's subscription only, never a cancelled one", async () => {
      const id = await newInstitute();
      const cancelledId = await addSubscription(id, {
        status: 'CANCELLED',
        endedAt: daysAgo(3),
      });
      const pastDueId = await addSubscription(id, { status: 'PAST_DUE' });
      const invoiceId = await addOverdueInvoice(id, pastDueId);
      const activate = vi.spyOn(instituteService, 'liftBillingSuspension');

      await pay(invoiceId);
      await liftChecked(activate, id);

      expect((await subscription(pastDueId)).status).toBe('ACTIVE');
      expect((await subscription(cancelledId)).status).toBe('CANCELLED');
    });

    it('lifts a billing suspension once the institute is covered again', async () => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      await sweep();
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source: 'BILLING' });
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      const res = await gqlRequest(result.httpServer, {
        query: /* GraphQL */ `
          mutation Assign($input: AssignPlanInput!) {
            assignPlanToInstitute(input: $input) { subscription { id } }
          }
        `,
        variables: { input: { tenantId: id, planId } },
        token: resellerToken,
      });
      expect(res.errors).toBeUndefined();

      await vi.waitFor(async () =>
        expect(await institute(id)).toEqual({ status: 'ACTIVE', source: null }),
      );
      const activated = emit.mock.calls.filter(
        ([pattern, data]) =>
          pattern === EVENT_PATTERNS.INSTITUTE.activated &&
          (data as { instituteId?: string }).instituteId === id,
      );
      expect(activated).toHaveLength(1);
      expect(activated[0]?.[1]).toMatchObject({ scope: 'billing', previousStatus: 'SUSPENDED' });
    });

    it.each([
      ['adminSuspendInstitute', 'PLATFORM'],
      ['resellerSuspendInstitute', 'RESELLER'],
    ] as const)('does not lift a suspension %s set', async (mutation, source) => {
      const id = await newInstitute();
      await suspendAs(mutation, id);
      const pastDueId = await addSubscription(id, { status: 'PAST_DUE' });
      const invoiceId = await addOverdueInvoice(id, pastDueId);
      const lift = vi.spyOn(instituteService, 'liftBillingSuspension');

      await pay(invoiceId);
      await liftChecked(lift, id);

      expect((await subscription(pastDueId)).status).toBe('ACTIVE');
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source });
    });

    it.each([
      ['adminSuspendInstitute', 'PLATFORM'],
      ['resellerSuspendInstitute', 'RESELLER'],
    ] as const)('does not lift a billing suspension %s took over', async (mutation, source) => {
      const id = await newInstitute();
      await addSubscription(id, { status: 'CANCELLED', endedAt: daysAgo(31) });
      await sweep();
      const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

      await suspendAs(mutation, id);
      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source });
      expect(suspendedEvents(emit, id)).toHaveLength(0);

      const pastDueId = await addSubscription(id, { status: 'PAST_DUE' });
      const invoiceId = await addOverdueInvoice(id, pastDueId);
      const lift = vi.spyOn(instituteService, 'liftBillingSuspension');
      await pay(invoiceId);
      await liftChecked(lift, id);

      expect(await institute(id)).toEqual({ status: 'SUSPENDED', source });
    });
  });

  describe('a paid invoice event', () => {
    it("does not restore a subscription of another institute than the invoice's", async () => {
      const id = await newInstitute();
      const otherId = await newInstitute();
      const otherSub = await addSubscription(otherId, { status: 'PAST_DUE' });

      await lapse.onInvoicePaid(otherSub, id);

      expect((await subscription(otherSub)).status).toBe('PAST_DUE');
    });
  });

  describe('rules the database holds', () => {
    it('refuses a suspension source on an institute that is not suspended', async () => {
      const id = await newInstitute();
      await expect(
        admin((tx) =>
          tx.update(institutes).set({ suspensionSource: 'BILLING' }).where(eq(institutes.id, id)),
        ),
      ).rejects.toMatchObject({ cause: { constraint: 'institutes_suspension_source_valid' } });
    });

    it('records when a subscription ended, and only on an ended one', async () => {
      const id = await newInstitute();
      const subId = await addSubscription(id, {});
      await expect(
        admin((tx) =>
          tx.update(subscriptions).set({ endedAt: new Date() }).where(eq(subscriptions.id, subId)),
        ),
      ).rejects.toMatchObject({ cause: { constraint: 'subscriptions_ended_valid' } });

      const before = new Date();
      await admin((tx) =>
        tx.update(subscriptions).set({ status: 'CANCELLED' }).where(eq(subscriptions.id, subId)),
      );
      const { endedAt } = await subscription(subId);
      expect(endedAt?.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    });
  });
});
