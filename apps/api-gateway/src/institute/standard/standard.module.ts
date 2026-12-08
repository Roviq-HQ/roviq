import { Module } from '@nestjs/common';
import { AcademicYearRepositoryModule } from '../academic-year/repositories/academic-year-repository.module.ts';
import { StandardRepositoryModule } from './repositories/standard-repository.module.ts';
import { StandardResolver } from './standard.resolver.ts';
import { StandardService } from './standard.service.ts';

@Module({
  imports: [StandardRepositoryModule, AcademicYearRepositoryModule],
  providers: [StandardService, StandardResolver],
  exports: [StandardService],
})
export class StandardModule {}
