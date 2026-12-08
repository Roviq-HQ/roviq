import { Module } from '@nestjs/common';
import { ResellerUserRepositoryModule } from './repositories/reseller-user-repository.module.ts';
import { ResellerUserResolver } from './reseller-user.resolver.ts';
import { ResellerUserService } from './reseller-user.service.ts';

@Module({
  imports: [ResellerUserRepositoryModule],
  providers: [ResellerUserService, ResellerUserResolver],
})
export class ResellerUserModule {}
