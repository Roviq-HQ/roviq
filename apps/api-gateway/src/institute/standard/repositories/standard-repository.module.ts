import { Module } from '@nestjs/common';
import { StandardDrizzleRepository } from './standard.drizzle-repository.ts';
import { StandardRepository } from './standard.repository.ts';

@Module({
  providers: [{ provide: StandardRepository, useClass: StandardDrizzleRepository }],
  exports: [StandardRepository],
})
export class StandardRepositoryModule {}
