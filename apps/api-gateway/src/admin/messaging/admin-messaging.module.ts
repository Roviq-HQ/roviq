import { Module } from '@nestjs/common';
import { AccountEventLoaders } from './account-event.loaders.ts';
import { AdminMessagingResolver } from './admin-messaging.resolver.ts';
import { AdminMessagingCoreModule } from './admin-messaging-core.module.ts';
import { AdminMessagingSenderFieldResolver } from './admin-messaging-sender-field.resolver.ts';

@Module({
  imports: [AdminMessagingCoreModule],
  providers: [AdminMessagingResolver, AdminMessagingSenderFieldResolver, AccountEventLoaders],
})
export class AdminMessagingModule {}
