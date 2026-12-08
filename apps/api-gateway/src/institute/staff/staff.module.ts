import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { FilesModule } from '../../files/files.module.ts';
import { SignInDetailsModule } from '../sign-in-details/sign-in-details.module.ts';
import { StaffRepositoryModule } from './repositories/staff-repository.module.ts';
import { StaffResolver } from './staff.resolver.ts';
import { StaffService } from './staff.service.ts';
import { StaffQualificationResolver } from './staff-qualification.resolver.ts';
import { StaffQualificationService } from './staff-qualification.service.ts';

@Module({
  imports: [AuthModule, FilesModule, SignInDetailsModule, StaffRepositoryModule],
  providers: [StaffService, StaffResolver, StaffQualificationService, StaffQualificationResolver],
  exports: [StaffService, StaffQualificationService],
})
export class StaffModule {}
