import { Module } from '@nestjs/common';
import { InstituteRoleDrizzleRepository } from './role.drizzle-repository.ts';
import { InstituteRoleRepository } from './role.repository.ts';

@Module({
  providers: [{ provide: InstituteRoleRepository, useClass: InstituteRoleDrizzleRepository }],
  exports: [InstituteRoleRepository],
})
export class InstituteRoleRepositoryModule {}
