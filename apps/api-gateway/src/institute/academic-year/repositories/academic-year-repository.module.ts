import { Module } from '@nestjs/common';
import { AcademicYearDrizzleRepository } from './academic-year.drizzle-repository.ts';
import { AcademicYearRepository } from './academic-year.repository.ts';

@Module({
  providers: [{ provide: AcademicYearRepository, useClass: AcademicYearDrizzleRepository }],
  exports: [AcademicYearRepository],
})
export class AcademicYearRepositoryModule {}
