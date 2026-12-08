import { Module } from '@nestjs/common';
import { AdminAttendanceDrizzleRepository } from './admin-attendance.drizzle-repository.ts';
import { AdminAttendanceRepository } from './admin-attendance.repository.ts';

@Module({
  providers: [{ provide: AdminAttendanceRepository, useClass: AdminAttendanceDrizzleRepository }],
  exports: [AdminAttendanceRepository],
})
export class AdminAttendanceRepositoryModule {}
