import { Module } from '@nestjs/common';
import { GuardianDrizzleRepository } from './guardian.drizzle-repository.ts';
import { GuardianRepository } from './guardian.repository.ts';

@Module({
  providers: [{ provide: GuardianRepository, useClass: GuardianDrizzleRepository }],
  exports: [GuardianRepository],
})
export class GuardianRepositoryModule {}
