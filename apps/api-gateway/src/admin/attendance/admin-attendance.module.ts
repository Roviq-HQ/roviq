import { Module } from '@nestjs/common';
import { AdminAttendanceResolver } from './admin-attendance.resolver.ts';
import { AdminAttendanceService } from './admin-attendance.service.ts';
import { AdminAttendanceRepositoryModule } from './repositories/admin-attendance-repository.module.ts';

@Module({
  imports: [AdminAttendanceRepositoryModule],
  providers: [AdminAttendanceService, AdminAttendanceResolver],
})
export class AdminAttendanceModule {}
