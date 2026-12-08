import { Module } from '@nestjs/common';
import { NotificationConfigResolver } from './notification-config.resolver.ts';
import { NotificationConfigService } from './notification-config.service.ts';
import { NotificationConfigRepositoryModule } from './repositories/notification-config-repository.module.ts';

@Module({
  imports: [NotificationConfigRepositoryModule],
  providers: [NotificationConfigService, NotificationConfigResolver],
})
export class NotificationConfigModule {}
