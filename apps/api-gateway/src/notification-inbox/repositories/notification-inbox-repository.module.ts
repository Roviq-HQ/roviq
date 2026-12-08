import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { DeviceTokenDrizzleRepository } from './device-token.drizzle-repository.ts';
import { DeviceTokenRepository } from './device-token.repository.ts';
import { NotificationInboxDrizzleRepository } from './notification-inbox.drizzle-repository.ts';
import { NotificationInboxRepository } from './notification-inbox.repository.ts';

@Module({
  imports: [DatabaseModule],
  providers: [
    { provide: NotificationInboxRepository, useClass: NotificationInboxDrizzleRepository },
    { provide: DeviceTokenRepository, useClass: DeviceTokenDrizzleRepository },
  ],
  exports: [NotificationInboxRepository, DeviceTokenRepository],
})
export class NotificationInboxRepositoryModule {}
