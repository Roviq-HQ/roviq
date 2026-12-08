import { Module } from '@nestjs/common';
import { AdminMessagingDrizzleRepository } from './admin-messaging.drizzle-repository.ts';
import { AdminMessagingRepository } from './admin-messaging.repository.ts';

@Module({
  providers: [{ provide: AdminMessagingRepository, useClass: AdminMessagingDrizzleRepository }],
  exports: [AdminMessagingRepository],
})
export class AdminMessagingRepositoryModule {}
