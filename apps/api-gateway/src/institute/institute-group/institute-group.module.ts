import { Module } from '@nestjs/common';
import { InstituteGroupResolver } from './institute-group.resolver.ts';
import { InstituteGroupService } from './institute-group.service.ts';
import { InstituteGroupRepositoryModule } from './repositories/institute-group-repository.module.ts';

@Module({
  imports: [InstituteGroupRepositoryModule],
  providers: [InstituteGroupService, InstituteGroupResolver],
  exports: [InstituteGroupService],
})
export class InstituteGroupModule {}
