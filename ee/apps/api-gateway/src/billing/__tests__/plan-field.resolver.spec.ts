import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SubscriptionPlanModel } from '../models/subscription-plan.model';
import { PlanFieldResolver } from '../plan-field.resolver';
import {
  type PlanSubscriberCounts,
  SubscriptionRepository,
} from '../repositories/subscription.repository';

const PLAN_A = 'plan-a';
const PLAN_B = 'plan-b';

function plan(id: string) {
  return createMock<SubscriptionPlanModel>({ id });
}

const counted = (total: number, active = total) => ({ total, active });

function setup(counts: Map<string, PlanSubscriberCounts>) {
  const countByPlanIds = vi.fn(
    async (ids: string[]) => new Map([...counts].filter(([id]) => ids.includes(id))),
  );
  const repo = createMock<SubscriptionRepository>({ countByPlanIds });
  return { resolver: new PlanFieldResolver(repo), countByPlanIds };
}

describe('PlanFieldResolver', () => {
  it('should return the new count on the next request after a subscription is added', async () => {
    const counts = new Map([[PLAN_A, counted(1)]]);
    const { resolver } = setup(counts);

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A))).toBe(1);

    counts.set(PLAN_A, counted(2));

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A))).toBe(2);
  });

  it('should count every plan of one request in a single query', async () => {
    const { resolver, countByPlanIds } = setup(
      new Map([
        [PLAN_A, counted(3)],
        [PLAN_B, counted(5)],
      ]),
    );

    const result = await Promise.all([
      resolver.resolveSubscriberCount(plan(PLAN_A)),
      resolver.resolveSubscriberCount(plan(PLAN_B)),
    ]);

    expect(result).toEqual([3, 5]);
    expect(countByPlanIds).toHaveBeenCalledTimes(1);
    expect(countByPlanIds).toHaveBeenCalledWith([PLAN_A, PLAN_B]);
  });

  it('should return 0 for a plan with no subscription', async () => {
    const { resolver } = setup(new Map());

    expect(await resolver.resolveSubscriberCount(plan(PLAN_A))).toBe(0);
    expect(await resolver.resolveActiveSubscriberCount(plan(PLAN_A))).toBe(0);
  });

  it('should answer both counts of a plan from one query', async () => {
    const { resolver, countByPlanIds } = setup(new Map([[PLAN_A, counted(4, 1)]]));

    const result = await Promise.all([
      resolver.resolveSubscriberCount(plan(PLAN_A)),
      resolver.resolveActiveSubscriberCount(plan(PLAN_A)),
    ]);

    expect(result).toEqual([4, 1]);
    expect(countByPlanIds).toHaveBeenCalledTimes(1);
  });
});
