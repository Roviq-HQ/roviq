import { Module } from '@nestjs/common';
import { LeaveDrizzleRepository } from './leave.drizzle-repository.ts';
import { LeaveRepository } from './leave.repository.ts';

@Module({
  providers: [{ provide: LeaveRepository, useClass: LeaveDrizzleRepository }],
  exports: [LeaveRepository],
})
export class LeaveRepositoryModule {}
