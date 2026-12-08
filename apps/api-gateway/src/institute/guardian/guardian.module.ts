import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { SignInDetailsModule } from '../sign-in-details/sign-in-details.module.ts';
import { GuardianResolver } from './guardian.resolver.ts';
import { GuardianService } from './guardian.service.ts';
import { GuardianQueryService } from './guardian-query.service.ts';
import { GuardianReadRepository } from './guardian-read.repository.ts';
import { GuardianRepositoryModule } from './repositories/guardian-repository.module.ts';

@Module({
  imports: [AuthModule, SignInDetailsModule, GuardianRepositoryModule],
  providers: [GuardianService, GuardianResolver, GuardianQueryService, GuardianReadRepository],
  exports: [GuardianService],
})
export class GuardianModule {}
