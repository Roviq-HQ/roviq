import { Module } from '@nestjs/common';
import { AcademicYearRepositoryModule } from '../academic-year/repositories/academic-year-repository.module.ts';
import { StandardRepositoryModule } from '../standard/repositories/standard-repository.module.ts';
import { ClassTeacherLoaders } from './class-teacher.loaders.ts';
import { SectionRepositoryModule } from './repositories/section-repository.module.ts';
import { SectionResolver } from './section.resolver.ts';
import { SectionService } from './section.service.ts';
import { SectionFieldResolver } from './section-field.resolver.ts';

@Module({
  // SS-003: section creation validates the parent standard's `streamApplicable`,
  // so the standard repo is needed at create-time.
  imports: [SectionRepositoryModule, StandardRepositoryModule, AcademicYearRepositoryModule],
  providers: [SectionService, SectionResolver, SectionFieldResolver, ClassTeacherLoaders],
  exports: [SectionService],
})
export class SectionModule {}
