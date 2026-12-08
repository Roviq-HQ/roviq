import { Module } from '@nestjs/common';
import { NotificationDeliveryDrizzleRepository } from './notification-delivery.drizzle-repository.ts';
import { NotificationDeliveryRepository } from './notification-delivery.repository.ts';

@Module({
  providers: [
    { provide: NotificationDeliveryRepository, useClass: NotificationDeliveryDrizzleRepository },
  ],
  exports: [NotificationDeliveryRepository],
})
export class NotificationDeliveryRepositoryModule {}
