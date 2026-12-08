import { Module } from '@nestjs/common';
import { InstituteRoleRepositoryModule } from './repositories/role-repository.module.ts';
import { InstituteRoleResolver } from './role.resolver.ts';
import { InstituteRoleService } from './role.service.ts';

@Module({
  imports: [InstituteRoleRepositoryModule],
  providers: [InstituteRoleService, InstituteRoleResolver],
  exports: [InstituteRoleService],
})
export class InstituteRoleModule {}
