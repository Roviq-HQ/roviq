import { Module } from '@nestjs/common';
import { ExaminationDrizzleRepository } from './examination.drizzle-repository.ts';
import { ExaminationRepository } from './examination.repository.ts';

@Module({
  providers: [{ provide: ExaminationRepository, useClass: ExaminationDrizzleRepository }],
  exports: [ExaminationRepository],
})
export class ExaminationRepositoryModule {}
