import { Module } from '@nestjs/common';
import { AttendanceDrizzleRepository } from './attendance.drizzle-repository.ts';
import { AttendanceRepository } from './attendance.repository.ts';

@Module({
  providers: [{ provide: AttendanceRepository, useClass: AttendanceDrizzleRepository }],
  exports: [AttendanceRepository],
})
export class AttendanceRepositoryModule {}
