import { Module } from '@nestjs/common';
import { StaffDrizzleRepository } from './staff.drizzle-repository.ts';
import { StaffRepository } from './staff.repository.ts';
import { StaffQualificationDrizzleRepository } from './staff-qualification.drizzle-repository.ts';
import { StaffQualificationRepository } from './staff-qualification.repository.ts';

@Module({
  providers: [
    { provide: StaffRepository, useClass: StaffDrizzleRepository },
    { provide: StaffQualificationRepository, useClass: StaffQualificationDrizzleRepository },
  ],
  exports: [StaffRepository, StaffQualificationRepository],
})
export class StaffRepositoryModule {}
