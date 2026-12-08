import { Module } from '@nestjs/common';
import { TimetableDrizzleRepository } from './timetable.drizzle-repository.ts';
import { TimetableRepository } from './timetable.repository.ts';

@Module({
  providers: [{ provide: TimetableRepository, useClass: TimetableDrizzleRepository }],
  exports: [TimetableRepository],
})
export class TimetableRepositoryModule {}
