import { Module } from '@nestjs/common';
import { AcademicYearRepositoryModule } from '../academic-year/repositories/academic-year-repository.module.ts';
import { TimetableRepositoryModule } from './repositories/timetable-repository.module.ts';
import { TimetableResolver } from './timetable.resolver.ts';
import { TimetableService } from './timetable.service.ts';
import { TimetableGenerationService } from './timetable-generation.service.ts';
import { TimetablePdfService } from './timetable-pdf.service.ts';
import { TimetableScheduleService } from './timetable-schedule.service.ts';
import { TimetableViewResolver } from './timetable-view.resolver.ts';
import { TimetableViewService } from './timetable-view.service.ts';

@Module({
  imports: [TimetableRepositoryModule, AcademicYearRepositoryModule],
  providers: [
    TimetableService,
    TimetableGenerationService,
    TimetableScheduleService,
    TimetableViewService,
    TimetablePdfService,
    TimetableResolver,
    TimetableViewResolver,
  ],
  exports: [TimetableService, TimetableScheduleService, TimetableViewService],
})
export class TimetableModule {}
