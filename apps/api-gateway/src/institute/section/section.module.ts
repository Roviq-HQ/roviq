import { Module } from '@nestjs/common';
import { AcademicYearRepositoryModule } from '../academic-year/repositories/academic-year-repository.module';
import { StandardRepositoryModule } from '../standard/repositories/standard-repository.module';
import { ClassTeacherLoaders } from './class-teacher.loaders';
import { SectionRepositoryModule } from './repositories/section-repository.module';
import { SectionResolver } from './section.resolver';
import { SectionService } from './section.service';
import { SectionFieldResolver } from './section-field.resolver';

@Module({
  // SS-003: section creation validates the parent standard's `streamApplicable`,
  // so the standard repo is needed at create-time.
  imports: [SectionRepositoryModule, StandardRepositoryModule, AcademicYearRepositoryModule],
  providers: [SectionService, SectionResolver, SectionFieldResolver, ClassTeacherLoaders],
  exports: [SectionService],
})
export class SectionModule {}
