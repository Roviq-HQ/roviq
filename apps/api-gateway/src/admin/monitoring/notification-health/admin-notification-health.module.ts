import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { AdminNotificationHealthResolver } from './admin-notification-health.resolver.ts';
import { NotificationHealthService } from './notification-health.service.ts';
import { NotificationHealthDrizzleRepository } from './repositories/notification-health.drizzle-repository.ts';
import { NotificationHealthRepository } from './repositories/notification-health.repository.ts';

@Module({
  imports: [DatabaseModule],
  providers: [
    { provide: NotificationHealthRepository, useClass: NotificationHealthDrizzleRepository },
    NotificationHealthService,
    AdminNotificationHealthResolver,
  ],
})
export class AdminNotificationHealthModule {}
