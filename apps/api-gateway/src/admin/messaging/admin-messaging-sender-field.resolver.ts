import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { assertPlatformContext, CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { AccountEventLoaders } from './account-event.loaders.ts';
import {
  AdminMessagingAccountEvent,
  AdminMessagingSender,
} from './models/admin-messaging-sender.model.ts';
import type { MessagingAccountEventRecord } from './repositories/types.ts';

@Resolver(() => AdminMessagingSender)
export class AdminMessagingSenderFieldResolver {
  constructor(private readonly events: AccountEventLoaders) {}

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
}
