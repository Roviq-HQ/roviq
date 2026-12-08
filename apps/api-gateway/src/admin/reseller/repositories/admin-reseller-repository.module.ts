import { Module } from '@nestjs/common';
import { AdminResellerDrizzleRepository } from './admin-reseller.drizzle-repository.ts';
import { AdminResellerRepository } from './admin-reseller.repository.ts';

@Module({
  providers: [{ provide: AdminResellerRepository, useClass: AdminResellerDrizzleRepository }],
  exports: [AdminResellerRepository],
})
export class AdminResellerRepositoryModule {}
