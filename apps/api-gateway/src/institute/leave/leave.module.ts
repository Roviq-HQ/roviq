import { Module } from '@nestjs/common';
import { FilesModule } from '../../files/files.module.ts';
import { LeaveResolver } from './leave.resolver.ts';
import { LeaveService } from './leave.service.ts';
import { LeaveRepositoryModule } from './repositories/leave-repository.module.ts';

@Module({
  imports: [LeaveRepositoryModule, FilesModule],
  providers: [LeaveService, LeaveResolver],
  exports: [LeaveService],
})
export class LeaveModule {}
