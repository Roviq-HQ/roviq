import { Int, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import DataLoader from 'dataloader';
import { SubscriptionPlanModel } from './models/subscription-plan.model';
import {
  type PlanSubscriberCounts,
  SubscriptionRepository,
} from './repositories/subscription.repository';

const NO_SUBSCRIBERS: PlanSubscriberCounts = { total: 0, active: 0 };

/**
 * Resolves computed fields on SubscriptionPlanModel.
 * One DataLoader batch counts the subscriptions of every plan of the request.
 */
@Resolver(() => SubscriptionPlanModel)
export class PlanFieldResolver {
  private readonly countLoader: DataLoader<string, PlanSubscriberCounts>;

  constructor(private readonly subscriptionRepo: SubscriptionRepository) {
    this.countLoader = new DataLoader(
      async (planIds: readonly string[]) => {
        const counts = await this.subscriptionRepo.countByPlanIds([...planIds]);
        return planIds.map((id) => counts.get(id) ?? NO_SUBSCRIBERS);
      },
      // The resolver is a singleton: a cached count would outlive every later subscription.
      { cache: false },
    );
  }

  @ResolveField('subscriberCount', () => Int)
  async resolveSubscriberCount(@Parent() plan: SubscriptionPlanModel): Promise<number> {
    return (await this.countLoader.load(plan.id)).total;
  }

  @ResolveField('activeSubscriberCount', () => Int)
  async resolveActiveSubscriberCount(@Parent() plan: SubscriptionPlanModel): Promise<number> {
    return (await this.countLoader.load(plan.id)).active;
  }
}
