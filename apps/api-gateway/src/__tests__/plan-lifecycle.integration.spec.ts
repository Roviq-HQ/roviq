/**
 * ROV-220: a plan is archived, restored, listed by status, and deleted only while no subscription
 * has ever used it.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { type AbilityRule, ErrorCode } from '@roviq/common-types';
import {
  type DrizzleDB,
  mkAdminCtx,
  mkResellerCtx,
  roles,
  SYSTEM_USER_ID,
  withAdmin,
  withReseller,
} from '@roviq/database';
import { plans, subscriptions } from '@roviq/ee-database';
import { EventBusService } from '@roviq/event-bus';
import {
  createInstituteToken,
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  type IntegrationAppResult,
  type TestReseller,
} from '@roviq/testing/integration';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SubscriptionRepository } from '../../../../ee/apps/api-gateway/src/billing/repositories/subscription.repository.ts';
import { AppModule } from '../app/app.module.ts';
import { foreignIdRequests } from './foreign-id-requests.ts';

const ORIGIN = 'test:plan-lifecycle';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const LIST = /* GraphQL */ `
  query ($status: [PlanStatus!], $includeDeleted: Boolean, $deletedOnly: Boolean, $first: Int = 100) {
    subscriptionPlans(
      status: $status
      includeDeleted: $includeDeleted
      deletedOnly: $deletedOnly
      first: $first
    ) {
      id
      status
      deletedAt
    }
  }
`;
const DEFAULT_LIST = 'query { subscriptionPlans(first: 100) { id } }';
const COUNTS = /* GraphQL */ `
  query ($id: ID!) {
    subscriptionPlan(id: $id) {
      subscriberCount
      activeSubscriberCount
    }
  }
`;
const MY_PLAN = /* GraphQL */ `
  query {
    mySubscription {
      plan {
        id
        subscriberCount
        activeSubscriberCount
      }
    }
  }
`;
const ARCHIVE = 'mutation ($id: ID!) { archivePlan(id: $id) { id status } }';
const RESTORE = 'mutation ($id: ID!) { restorePlan(id: $id) { id status } }';
const DELETE = 'mutation ($id: ID!) { deletePlan(id: $id) }';
const UPDATE = /* GraphQL */ `
  mutation ($id: ID!) {
    updateSubscriptionPlan(id: $id, input: { version: 1, sortOrder: 7 }) {
      id
    }
  }
`;
const ASSIGN = /* GraphQL */ `
  mutation ($tenantId: ID!, $planId: ID!) {
    assignPlanToInstitute(input: { tenantId: $tenantId, planId: $planId }) {
      subscription {
        id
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

type Status = (typeof subscriptions.$inferSelect)['status'];

describe('the life of a subscription plan (ROV-220)', () => {
  let app: IntegrationAppResult;
  let reseller: TestReseller;
  let token: string;
  let other: TestReseller;
  let otherPlanId: string;

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [other, otherPlanId],
    specFile: import.meta.filename,
  });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(app.db, mkAdminCtx(ORIGIN), fn);
  const asReseller = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withReseller(app.db, mkResellerCtx(reseller.resellerId, ORIGIN), fn);

  const send = (query: string, variables: Record<string, unknown> = {}, as = token) =>
    request<Record<string, unknown>>({ query, variables, token: as });

  const codeOf = async (query: string, variables: Record<string, unknown>, as = token) =>
    (await send(query, variables, as)).errors?.[0]?.extensions?.code;

  const tokenFor = (r: TestReseller, roleId = r.roleId) =>
    createResellerToken({
      sub: r.userId,
      resellerId: r.resellerId,
      membershipId: r.membershipId,
      roleId,
    });

  const addPlan = (
    values: Partial<typeof plans.$inferInsert> = {},
    resellerId = reseller.resellerId,
  ) =>
    asAdmin(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values({
          resellerId,
          name: { en: 'Plan' },
          code: randomUUID().slice(0, 8),
          interval: 'MONTHLY',
          amount: 0n,
          ...values,
          ...BY,
        })
        .returning({ id: plans.id });
      return plan.id;
    });

  const newTenant = async () =>
    (await createTestInstitute(app.db, { resellerId: reseller.resellerId })).tenantId;

  const addSubscription = async (planId: string, status: Status) => {
    const tenantId = await newTenant();
    return asAdmin(async (tx) => {
      const [row] = await tx
        .insert(subscriptions)
        .values({ tenantId, resellerId: reseller.resellerId, planId, status, ...BY })
        .returning({ id: subscriptions.id });
      return row.id;
    });
  };

  const planRow = (id: string) =>
    asAdmin(async (tx) => {
      const [row] = await tx
        .select({ status: plans.status, deletedAt: plans.deletedAt, version: plans.version })
        .from(plans)
        .where(eq(plans.id, id));
      return row;
    });

  const subscriptionsOn = (planId: string) =>
    asAdmin((tx) =>
      tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.planId, planId))
        .orderBy(asc(subscriptions.id)),
    );

  const listed = async (variables: Record<string, unknown>) => {
    const res = await send(LIST, variables);
    expect(res.errors).toBeUndefined();
    assert(res.data);
    return (res.data.subscriptionPlans as { id: string }[]).map((plan) => plan.id);
  };

  beforeAll(async () => {
    process.env.ROVIQ_EE = 'true';
    process.env.BILLING_ENCRYPTION_KEY =
      process.env.BILLING_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    app = await createIntegrationApp({ modules: [AppModule] });
    reseller = await createTestReseller(app.db);
    other = await createTestReseller(app.db);
    token = tokenFor(reseller);
    otherPlanId = await addPlan({}, other.resellerId);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('archiving and restoring', () => {
    it('archives a plan in use, restores it, and leaves its subscription alone', async () => {
      const id = await addPlan();
      const subscriptionId = await addSubscription(id, 'ACTIVE');
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

      expect((await send(ARCHIVE, { id })).data).toEqual({
        archivePlan: { id, status: 'INACTIVE' },
      });
      expect((await send(RESTORE, { id })).data).toEqual({ restorePlan: { id, status: 'ACTIVE' } });

      expect(emit.mock.calls.map(([pattern]) => pattern)).toEqual(
        expect.arrayContaining(['BILLING.plan.archived', 'BILLING.plan.restored']),
      );
      emit.mockRestore();
      expect(await subscriptionsOn(id)).toEqual([{ id: subscriptionId }]);
    });

    it.each([
      ['archiving an archived plan', ARCHIVE, 'INACTIVE', ErrorCode.PLAN_ALREADY_ARCHIVED],
      ['restoring an active plan', RESTORE, 'ACTIVE', ErrorCode.PLAN_NOT_ARCHIVED],
    ] as const)('refuses %s, without an event', async (_name, mutation, status, code) => {
      const id = await addPlan({ status });
      const before = await planRow(id);
      const emit = vi.spyOn(app.app.get(EventBusService), 'emit');

      expect(await codeOf(mutation, { id })).toBe(code);

      expect(emit).not.toHaveBeenCalled();
      emit.mockRestore();
      expect(await planRow(id)).toEqual(before);
    });

    it.each([
      ['archivePlan', ARCHIVE, 'ACTIVE', ErrorCode.PLAN_NOT_FOUND],
      ['restorePlan', RESTORE, 'INACTIVE', ErrorCode.PLAN_NOT_FOUND],
      ['deletePlan', DELETE, 'ACTIVE', ErrorCode.PLAN_NOT_FOUND],
      ['updateSubscriptionPlan', UPDATE, 'ACTIVE', ErrorCode.PLAN_NOT_FOUND],
    ] as const)('%s does not reach a deleted plan', async (_name, mutation, status, code) => {
      const id = await addPlan({ status, deletedAt: new Date(), deletedBy: SYSTEM_USER_ID });
      const before = await planRow(id);

      expect(await codeOf(mutation, { id })).toBe(code);
      expect(await planRow(id)).toEqual(before);
    });
  });

  describe('deleting', () => {
    it('deletes a plan no subscription ever used', async () => {
      const id = await addPlan();

      expect((await send(DELETE, { id })).data).toEqual({ deletePlan: true });

      expect((await planRow(id)).deletedAt).toBeInstanceOf(Date);
      expect(await codeOf(DELETE, { id })).toBe(ErrorCode.PLAN_NOT_FOUND);
    });

    it.each<Status>(['TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE', 'CANCELLED', 'EXPIRED'])(
      'refuses a plan with a %s subscription',
      async (status) => {
        const id = await addPlan();
        await addSubscription(id, status);

        const res = await send(DELETE, { id });

        expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.PLAN_HAS_HISTORY);
        expect((await planRow(id)).deletedAt).toBeNull();
      },
    );

    it('refuses a plan a subscription has left, after several changes too', async () => {
      const [first, second, third] = [await addPlan(), await addPlan(), await addPlan()];
      const subscriptionId = await addSubscription(first, 'ACTIVE');
      for (const newPlanId of [second, third]) {
        expect((await send(CHANGE, { subscriptionId, newPlanId })).errors).toBeUndefined();
      }

      for (const id of [first, second, third]) {
        expect(await codeOf(DELETE, { id })).toBe(ErrorCode.PLAN_HAS_HISTORY);
      }
      expect((await send(COUNTS, { id: first })).data).toEqual({
        subscriptionPlan: { subscriberCount: 1, activeSubscriberCount: 0 },
      });
    });

    it('waits for a subscription being made on the plan, then refuses', async () => {
      const id = await addPlan();
      const tenantId = await newTenant();
      let answer: Promise<unknown> | undefined;
      let settled = false;

      await asReseller(async (tx) => {
        await tx
          .insert(subscriptions)
          .values({ tenantId, resellerId: reseller.resellerId, planId: id, ...BY });
        answer = codeOf(DELETE, { id }).finally(() => {
          settled = true;
        });
        await setTimeout(1_500);
        expect(settled).toBe(false);
      });

      expect(await answer).toBe(ErrorCode.PLAN_HAS_HISTORY);
      expect((await planRow(id)).deletedAt).toBeNull();
    });
  });

  describe('taking a plan', () => {
    it.each([
      ['an archived plan', { status: 'INACTIVE' as const }, ErrorCode.PLAN_NOT_ACTIVE],
      [
        'a deleted plan',
        { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID },
        ErrorCode.PLAN_NOT_FOUND,
      ],
    ])('refuses to assign or change to %s', async (_name, values, code) => {
      const planId = await addPlan(values);
      const subscriptionId = await addSubscription(await addPlan(), 'ACTIVE');

      expect(await codeOf(ASSIGN, { tenantId: await newTenant(), planId })).toBe(code);
      expect(await codeOf(CHANGE, { subscriptionId, newPlanId: planId })).toBe(code);

      expect(await subscriptionsOn(planId)).toEqual([]);
    });

    it.each([
      ['archived', { status: 'INACTIVE' as const }, ErrorCode.PLAN_NOT_ACTIVE],
      ['deleted', { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID }, ErrorCode.PLAN_NOT_FOUND],
    ])('waits while the plan is being %s, then refuses', async (_name, change, code) => {
      const planId = await addPlan();
      const tenantId = await newTenant();
      const subscriptionId = await addSubscription(await addPlan(), 'ACTIVE');
      const answers: Promise<unknown>[] = [];
      let settled = 0;

      // Uncommitted, so the check before the write still reads an active plan.
      await asReseller(async (tx) => {
        await tx.update(plans).set(change).where(eq(plans.id, planId));
        answers.push(codeOf(ASSIGN, { tenantId, planId }));
        answers.push(codeOf(CHANGE, { subscriptionId, newPlanId: planId }));
        for (const answer of answers) void answer.finally(() => settled++);
        await setTimeout(1_500);
        expect(settled).toBe(0);
      });

      expect(await Promise.all(answers)).toEqual([code, code]);
      expect(await subscriptionsOn(planId)).toEqual([]);
    });

    it.each(['CANCELLED', 'PAUSED'] as const)(
      'waits while the subscription becomes %s, then refuses the change',
      async (status) => {
        const [from, to] = [await addPlan(), await addPlan()];
        const subscriptionId = await addSubscription(from, 'ACTIVE');
        let answer: Promise<unknown> | undefined;
        let settled = false;

        await asReseller(async (tx) => {
          await tx
            .update(subscriptions)
            .set({ status })
            .where(eq(subscriptions.id, subscriptionId));
          answer = codeOf(CHANGE, { subscriptionId, newPlanId: to }).finally(() => {
            settled = true;
          });
          await setTimeout(1_500);
          expect(settled).toBe(false);
        });

        expect(await answer).toBe(ErrorCode.SUBSCRIPTION_TERMINAL);
        expect(await subscriptionsOn(to)).toEqual([]);
        expect(await subscriptionsOn(from)).toEqual([{ id: subscriptionId }]);
      },
    );

    it('keeps the plan a subscription left when two changes run at once', async () => {
      const [from, left, right] = [await addPlan(), await addPlan(), await addPlan()];
      const subscriptionId = await addSubscription(from, 'ACTIVE');

      const codes = await Promise.all(
        [left, right].map((newPlanId) => codeOf(CHANGE, { subscriptionId, newPlanId })),
      );

      const refused = codes.filter((code) => code !== undefined);
      expect(refused.length).toBeLessThanOrEqual(1);
      for (const code of refused) expect(code).toBe(ErrorCode.CONCURRENT_MODIFICATION);
      const taken = [left, right].filter((_id, i) => codes[i] === undefined);
      for (const id of [from, ...taken]) {
        expect(await codeOf(DELETE, { id })).toBe(ErrorCode.PLAN_HAS_HISTORY);
      }
    });
  });

  describe('listing and counting', () => {
    it('lists active plans unless told otherwise, and deleted ones only when asked', async () => {
      const active = await addPlan();
      const archived = await addPlan({ status: 'INACTIVE' });
      const deleted = await addPlan({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID });
      const mine = (ids: string[]) =>
        ids.filter((id) => [active, archived, deleted].includes(id)).sort();

      const res = await send(DEFAULT_LIST);
      assert(res.data);
      const byDefault = (res.data.subscriptionPlans as { id: string }[]).map((p) => p.id);
      expect(mine(byDefault)).toEqual([active]);
      expect(mine(await listed({ status: ['INACTIVE'] }))).toEqual([archived]);
      expect(mine(await listed({ status: ['ACTIVE', 'INACTIVE'] }))).toEqual(
        [active, archived].sort(),
      );
      expect(mine(await listed({ status: ['ACTIVE', 'INACTIVE'], includeDeleted: true }))).toEqual(
        [active, archived, deleted].sort(),
      );
    });

    it('lists nothing but deleted plans, not cut short by newer live ones', async () => {
      const deleted = await addPlan({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID });
      await addPlan();
      const status = ['ACTIVE', 'INACTIVE'];

      expect(await listed({ status, deletedOnly: true, first: 1 })).toEqual([deleted]);
      const res = await send(LIST, { status, deletedOnly: true });
      assert(res.data);
      for (const plan of res.data.subscriptionPlans as { deletedAt: string | null }[]) {
        expect(plan.deletedAt).not.toBeNull();
      }
    });

    it("never lists another reseller's plans, deleted ones included", async () => {
      const deleted = await addPlan(
        { deletedAt: new Date(), deletedBy: SYSTEM_USER_ID },
        other.resellerId,
      );

      const status = ['ACTIVE', 'INACTIVE'];
      const ids = [
        ...(await listed({ status, includeDeleted: true })),
        ...(await listed({ status, deletedOnly: true })),
      ];

      expect(ids).not.toContain(otherPlanId);
      expect(ids).not.toContain(deleted);
    });

    it('refuses deleted plans to a role that may only read plans', async () => {
      const abilities: AbilityRule[] = [{ action: 'read', subject: 'SubscriptionPlan' }];
      const [role] = await asAdmin((tx) =>
        tx
          .insert(roles)
          .values({
            name: { en: `Reader ${randomUUID()}` },
            scope: 'reseller',
            resellerId: reseller.resellerId,
            abilities,
            isDefault: false,
            isSystem: false,
            ...BY,
          })
          .returning({ id: roles.id }),
      );
      const reader = tokenFor(reseller, role.id);

      expect(await codeOf(LIST, { includeDeleted: true }, reader)).toBe(ErrorCode.FORBIDDEN);
      expect(await codeOf(LIST, { deletedOnly: true }, reader)).toBe(ErrorCode.FORBIDDEN);
      expect((await send(LIST, {}, reader)).errors).toBeUndefined();
    });

    it('counts every subscription ever, and those that have not ended', async () => {
      const id = await addPlan();
      for (const status of [
        'TRIALING',
        'ACTIVE',
        'PAUSED',
        'PAST_DUE',
        'CANCELLED',
        'EXPIRED',
      ] as const) {
        await addSubscription(id, status);
      }

      expect((await send(COUNTS, { id })).data).toEqual({
        subscriptionPlan: { subscriberCount: 6, activeSubscriberCount: 4 },
      });
    });

    it('gives the counts to the reseller, and null to an institute on the plan', async () => {
      const id = await addPlan();
      const institute = await createTestInstitute(app.db, { resellerId: reseller.resellerId });
      await asAdmin((tx) =>
        tx.insert(subscriptions).values({
          tenantId: institute.tenantId,
          resellerId: reseller.resellerId,
          planId: id,
          ...BY,
        }),
      );
      const instituteToken = createInstituteToken({
        sub: institute.userId,
        tenantId: institute.tenantId,
        resellerId: reseller.resellerId,
        membershipId: institute.membershipId,
        roleId: institute.roleId,
      });

      const res = await send(MY_PLAN, {}, instituteToken);

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({
        mySubscription: { plan: { id, subscriberCount: null, activeSubscriberCount: null } },
      });
      expect((await send(COUNTS, { id })).data).toEqual({
        subscriptionPlan: { subscriberCount: 1, activeSubscriberCount: 1 },
      });
    });

    it("counts nothing on another reseller's plan", async () => {
      const id = await addPlan();
      await addSubscription(id, 'ACTIVE');
      const repository = app.app.get(SubscriptionRepository);

      expect(await repository.countByPlanIds(other.resellerId, [id])).toEqual(new Map());
      expect(await repository.countByPlanIds(reseller.resellerId, [id])).toEqual(
        new Map([[id, { total: 1, active: 1 }]]),
      );
    });
  });

  it.each([
    ['archivePlan', ARCHIVE],
    ['restorePlan', RESTORE],
    ['deletePlan', DELETE],
  ])("%s answers another reseller's plan like an unknown one", async (_name, mutation) => {
    const before = await planRow(otherPlanId);

    expect(await codeOf(mutation, { id: otherPlanId })).toBe(ErrorCode.PLAN_NOT_FOUND);
    expect(await planRow(otherPlanId)).toEqual(before);
  });
});
