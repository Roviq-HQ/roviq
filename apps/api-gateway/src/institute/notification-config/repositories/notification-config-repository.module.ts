import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { NotificationConfigDrizzleRepository } from './notification-config.drizzle-repository.ts';
import { NotificationConfigRepository } from './notification-config.repository.ts';

@Module({
  imports: [DatabaseModule],
  providers: [
    {
      provide: NotificationConfigRepository,
      useClass: NotificationConfigDrizzleRepository,
    },
  ],
  exports: [NotificationConfigRepository],
})
export class NotificationConfigRepositoryModule {}
