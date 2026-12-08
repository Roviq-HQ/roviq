import { Module } from '@nestjs/common';
import { DlqDrizzleRepository } from './dlq.drizzle-repository.ts';
import { DlqRepository } from './dlq.repository.ts';

@Module({
  providers: [{ provide: DlqRepository, useClass: DlqDrizzleRepository }],
  exports: [DlqRepository],
})
export class DlqRepositoryModule {}
