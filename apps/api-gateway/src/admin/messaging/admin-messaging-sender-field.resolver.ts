import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { assertPlatformContext, CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { AccountEventLoaders } from './account-event.loaders.ts';
import { DeliveryHealthLoaders } from './delivery-health.loaders.ts';
import {
  AdminMessagingAccountEvent,
  AdminMessagingDeliveryHealth,
  AdminMessagingSender,
} from './models/admin-messaging-sender.model.ts';
import type {
  MessagingAccountEventRecord,
  MessagingDeliveryHealthRecord,
} from './repositories/types.ts';

@Resolver(() => AdminMessagingSender)
export class AdminMessagingSenderFieldResolver {
  constructor(
    private readonly events: AccountEventLoaders,
    private readonly health: DeliveryHealthLoaders,
  ) {}

  @ResolveField(() => AdminMessagingAccountEvent, {
    nullable: true,
    description:
      "The newest event that alerts, else the newest, of the sender's provider account; one about another sender's number is left out. Null when there is none.",
  })
  async latestAccountEvent(
    @Parent() sender: AdminMessagingSender,
    @CurrentUser() user: AuthUser,
  ): Promise<MessagingAccountEventRecord | null> {
    // Guards do not run on a field here; every platform role may read senders.
    assertPlatformContext(user);
    return this.events.latest(user).load(sender.id);
  }

  @ResolveField(() => AdminMessagingDeliveryHealth, {
    description:
      'Whether the messages of this sender arrive: those the provider took and never reported on, the last reported failure, and the last delivery check of each template category.',
  })
  async deliveryHealth(
    @Parent() sender: AdminMessagingSender,
    @CurrentUser() user: AuthUser,
  ): Promise<MessagingDeliveryHealthRecord> {
    // Guards do not run on a field here; every platform role may read senders.
    assertPlatformContext(user);
    return this.health.of(user).load(sender.id);
  }
}
