import { Module } from '@nestjs/common';
import { ConsentDrizzleRepository } from './consent.drizzle-repository.ts';
import { ConsentRepository } from './consent.repository.ts';

@Module({
  providers: [{ provide: ConsentRepository, useClass: ConsentDrizzleRepository }],
  exports: [ConsentRepository],
})
export class ConsentRepositoryModule {}
