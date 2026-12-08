import { Module } from '@nestjs/common';
import { AcademicYearResolver } from './academic-year.resolver.ts';
import { AcademicYearService } from './academic-year.service.ts';
import { AcademicYearRepositoryModule } from './repositories/academic-year-repository.module.ts';

@Module({
  imports: [AcademicYearRepositoryModule],
  providers: [AcademicYearService, AcademicYearResolver],
  exports: [AcademicYearService],
})
export class AcademicYearModule {}
