import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { AdminNotificationDeliveryRepository } from './admin-notification-delivery.repository.ts';
import { AdminNotificationDeliveryResolver } from './admin-notification-delivery.resolver.ts';
import { AdminNotificationDeliveryService } from './admin-notification-delivery.service.ts';

@Module({
  imports: [DatabaseModule],
  providers: [
    AdminNotificationDeliveryRepository,
    AdminNotificationDeliveryService,
    AdminNotificationDeliveryResolver,
  ],
})
export class AdminNotificationModule {}
