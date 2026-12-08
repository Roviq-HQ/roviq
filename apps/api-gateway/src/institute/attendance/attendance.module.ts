import { Module } from '@nestjs/common';
import { HolidayModule } from '../holiday/holiday.module.ts';
import { LeaveModule } from '../leave/leave.module.ts';
import { StudentModule } from '../student/student.module.ts';
import { AttendanceResolver } from './attendance.resolver.ts';
import { AttendanceService } from './attendance.service.ts';
import { AttendanceRepositoryModule } from './repositories/attendance-repository.module.ts';

@Module({
  imports: [AttendanceRepositoryModule, StudentModule, LeaveModule, HolidayModule],
  providers: [AttendanceService, AttendanceResolver],
  exports: [AttendanceService],
})
export class AttendanceModule {}
