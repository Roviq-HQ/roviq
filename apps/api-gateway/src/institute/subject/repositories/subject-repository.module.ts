import { Module } from '@nestjs/common';
import { SubjectDrizzleRepository } from './subject.drizzle-repository.ts';
import { SubjectRepository } from './subject.repository.ts';

@Module({
  providers: [{ provide: SubjectRepository, useClass: SubjectDrizzleRepository }],
  exports: [SubjectRepository],
})
export class SubjectRepositoryModule {}
