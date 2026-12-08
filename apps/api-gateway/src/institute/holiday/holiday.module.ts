import { Module } from '@nestjs/common';
import { HolidayResolver } from './holiday.resolver.ts';
import { HolidayService } from './holiday.service.ts';
import { HolidayRepositoryModule } from './repositories/holiday-repository.module.ts';

@Module({
  imports: [HolidayRepositoryModule],
  providers: [HolidayService, HolidayResolver],
  exports: [HolidayService],
})
export class HolidayModule {}
