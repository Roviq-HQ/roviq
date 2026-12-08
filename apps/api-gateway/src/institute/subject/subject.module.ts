import { Module } from '@nestjs/common';
import { AcademicYearRepositoryModule } from '../academic-year/repositories/academic-year-repository.module.ts';
import { SubjectRepositoryModule } from './repositories/subject-repository.module.ts';
import { SubjectResolver } from './subject.resolver.ts';
import { SubjectService } from './subject.service.ts';

@Module({
  imports: [SubjectRepositoryModule, AcademicYearRepositoryModule],
  providers: [SubjectService, SubjectResolver],
  exports: [SubjectService],
})
export class SubjectModule {}
