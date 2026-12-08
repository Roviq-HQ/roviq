import { Module } from '@nestjs/common';
import { HolidayDrizzleRepository } from './holiday.drizzle-repository.ts';
import { HolidayRepository } from './holiday.repository.ts';

@Module({
  providers: [{ provide: HolidayRepository, useClass: HolidayDrizzleRepository }],
  exports: [HolidayRepository],
})
export class HolidayRepositoryModule {}
