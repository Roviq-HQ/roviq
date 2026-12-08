import { Module } from '@nestjs/common';
import { ResellerUserDrizzleRepository } from './reseller-user.drizzle-repository.ts';
import { ResellerUserRepository } from './reseller-user.repository.ts';

@Module({
  providers: [{ provide: ResellerUserRepository, useClass: ResellerUserDrizzleRepository }],
  exports: [ResellerUserRepository],
})
export class ResellerUserRepositoryModule {}
