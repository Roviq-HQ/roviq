import { Int, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { SubscriptionPlanModel } from './models/subscription-plan.model.ts';
import {
  type PlanSubscriberCounts,
  SubscriptionRepository,
} from './repositories/subscription.repository.ts';

interface CountKey {
  resellerId: string;
  planId: string;
}

const NO_SUBSCRIBERS: PlanSubscriberCounts = { total: 0, active: 0 };

/**
 * Resolves the counts of SubscriptionPlanModel. They are the reseller's own: an institute, which
 * reads the plan of its subscription through the same type, gets null.
 */
@Resolver(() => SubscriptionPlanModel)
export class PlanFieldResolver {
  private readonly countLoader: DataLoader<CountKey, PlanSubscriberCounts>;

  constructor(private readonly subscriptionRepo: SubscriptionRepository) {
    this.countLoader = new DataLoader(
      (keys: readonly CountKey[]) => this.countAll(keys),
      // The resolver is a singleton: a cached count would outlive every later subscription.
      { cache: false },
    );
  }

  @ResolveField('subscriberCount', () => Int, { nullable: true })
  async resolveSubscriberCount(
    @Parent() plan: SubscriptionPlanModel,
    @CurrentUser() user: AuthUser,
  ): Promise<number | null> {
    return (await this.countsOf(plan, user))?.total ?? null;
  }

  @ResolveField('activeSubscriberCount', () => Int, { nullable: true })
  async resolveActiveSubscriberCount(
    @Parent() plan: SubscriptionPlanModel,
    @CurrentUser() user: AuthUser,
  ): Promise<number | null> {
    return (await this.countsOf(plan, user))?.active ?? null;
  }

  private async countsOf(plan: SubscriptionPlanModel, user: AuthUser) {
    if (user.scope !== 'reseller' || !user.resellerId) return null;
    return this.countLoader.load({ resellerId: user.resellerId, planId: plan.id });
  }

  /** One query per reseller; a batch may hold requests of several. */
  private async countAll(keys: readonly CountKey[]): Promise<PlanSubscriberCounts[]> {
    const planIds = new Map<string, Set<string>>();
    for (const { resellerId, planId } of keys) {
      const ids = planIds.get(resellerId) ?? new Set();
      planIds.set(resellerId, ids.add(planId));
    }
    const counts = new Map(
      await Promise.all(
        [...planIds].map(
          async ([resellerId, ids]) =>
            [resellerId, await this.subscriptionRepo.countByPlanIds(resellerId, [...ids])] as const,
        ),
      ),
    );
    return keys.map(
      ({ resellerId, planId }) => counts.get(resellerId)?.get(planId) ?? NO_SUBSCRIBERS,
    );
  }
}
