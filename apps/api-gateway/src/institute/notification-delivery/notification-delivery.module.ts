import { Module } from '@nestjs/common';
import { NotificationDeliveryResolver } from './notification-delivery.resolver.ts';
import { NotificationDeliveryService } from './notification-delivery.service.ts';
import { NotificationDeliveryRepositoryModule } from './repositories/notification-delivery-repository.module.ts';

@Module({
  imports: [NotificationDeliveryRepositoryModule],
  providers: [NotificationDeliveryService, NotificationDeliveryResolver],
})
export class NotificationDeliveryModule {}
