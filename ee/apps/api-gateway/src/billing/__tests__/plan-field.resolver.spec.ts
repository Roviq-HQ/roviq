import type { AuthUser } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SubscriptionPlanModel } from '../models/subscription-plan.model.ts';
import { PlanFieldResolver } from '../plan-field.resolver.ts';
import {
  type PlanSubscriberCounts,
  SubscriptionRepository,
} from '../repositories/subscription.repository.ts';

const PLAN_A = 'plan-a';
const PLAN_B = 'plan-b';

const plan = (id: string) => createMock<SubscriptionPlanModel>({ id });
const caller = (scope: AuthUser['scope'], resellerId = 'reseller-1') =>
  createMock<AuthUser>({ scope, resellerId });
const reseller = caller('reseller');

const counted = (total: number, active = total) => ({ total, active });

function setup(counts: Map<string, PlanSubscriberCounts>) {
  const countByPlanIds = vi.fn(
    async (_resellerId: string, ids: string[]) =>
      new Map([...counts].filter(([id]) => ids.includes(id))),
  );
  const repo = createMock<SubscriptionRepository>({ countByPlanIds });
  return { resolver: new PlanFieldResolver(repo), countByPlanIds };
}

describe('PlanFieldResolver', () => {
  it('should return the new count on the next request after a subscription is added', async () => {
    const counts = new Map([[PLAN_A, counted(1)]]);
    const { resolver } = setup(counts);

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A), reseller)).toBe(1);

    counts.set(PLAN_A, counted(2));

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A), reseller)).toBe(2);
  });

  it('should count every plan of one request, both counts of each, in a single query', async () => {
    const { resolver, countByPlanIds } = setup(
      new Map([
        [PLAN_A, counted(3, 1)],
        [PLAN_B, counted(5)],
      ]),
    );

    const result = await Promise.all([
      resolver.resolveSubscriberCount(plan(PLAN_A), reseller),
      resolver.resolveActiveSubscriberCount(plan(PLAN_A), reseller),
      resolver.resolveSubscriberCount(plan(PLAN_B), reseller),
    ]);

    expect(result).toEqual([3, 1, 5]);
    expect(countByPlanIds.mock.calls).toEqual([['reseller-1', [PLAN_A, PLAN_B]]]);
  });

  it('should count for each reseller on its own when a batch holds two', async () => {
    const { resolver, countByPlanIds } = setup(new Map([[PLAN_A, counted(3)]]));

    await Promise.all([
      resolver.resolveSubscriberCount(plan(PLAN_A), reseller),
      resolver.resolveSubscriberCount(plan(PLAN_A), caller('reseller', 'reseller-2')),
    ]);

    expect(countByPlanIds.mock.calls).toEqual([
      ['reseller-1', [PLAN_A]],
      ['reseller-2', [PLAN_A]],
    ]);
  });

  it('should return 0 for a plan with no subscription', async () => {
    const { resolver } = setup(new Map());

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A), reseller)).toBe(0);
    expect(await resolver.resolveActiveSubscriberCount(plan(PLAN_A), reseller)).toBe(0);
  });

  it.each(['institute', 'platform'] as const)(
    'should give a caller of the %s scope no count',
    async (scope) => {
      const { resolver, countByPlanIds } = setup(new Map([[PLAN_A, counted(3)]]));

      expect(await resolver.resolveSubscriberCount(plan(PLAN_A), caller(scope))).toBeNull();
      expect(await resolver.resolveActiveSubscriberCount(plan(PLAN_A), caller(scope))).toBeNull();
      expect(countByPlanIds).not.toHaveBeenCalled();
    },
  );
});
