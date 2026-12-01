import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { assertPlatformContext, CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { AccountEventLoaders } from './account-event.loaders';
import {
  AdminMessagingAccountEvent,
  AdminMessagingSender,
} from './models/admin-messaging-sender.model';
import type { MessagingAccountEventRecord } from './repositories/types';

// Field-only: the parent was already read through AdminMessagingResolver's guards.
@Resolver(() => AdminMessagingSender)
export class AdminMessagingSenderFieldResolver {
  constructor(private readonly events: AccountEventLoaders) {}

  @ResolveField(() => AdminMessagingAccountEvent, {
    nullable: true,
    description: "The newest event of the sender's provider account; null when there is none.",
  })
  async latestAccountEvent(
    @Parent() sender: AdminMessagingSender,
    @CurrentUser() user: AuthUser,
  ): Promise<MessagingAccountEventRecord | null> {
    if (sender.providerAccountId === null) return null;
    assertPlatformContext(user);
    return this.events.latest(user).load(sender.providerAccountId);
  }
}
