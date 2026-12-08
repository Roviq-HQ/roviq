import { Module } from '@nestjs/common';
import { FilesModule } from '../../files/files.module.ts';
import { AdminUserResolver } from './admin-user.resolver.ts';
import { AdminUserService } from './admin-user.service.ts';
import { AdminUserDrizzleRepository } from './repositories/admin-user.drizzle-repository.ts';
import { AdminUserRepository } from './repositories/admin-user.repository.ts';

@Module({
  imports: [FilesModule],
  providers: [
    { provide: AdminUserRepository, useClass: AdminUserDrizzleRepository },
    AdminUserService,
    AdminUserResolver,
  ],
})
export class AdminUserModule {}
