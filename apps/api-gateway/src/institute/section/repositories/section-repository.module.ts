import { Module } from '@nestjs/common';
import { SectionDrizzleRepository } from './section.drizzle-repository.ts';
import { SectionRepository } from './section.repository.ts';

@Module({
  providers: [{ provide: SectionRepository, useClass: SectionDrizzleRepository }],
  exports: [SectionRepository],
})
export class SectionRepositoryModule {}
