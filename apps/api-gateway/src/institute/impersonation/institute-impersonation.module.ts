import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { InstituteImpersonationResolver } from './institute-impersonation.resolver.ts';

@Module({
  imports: [AuthModule], // provides ImpersonationService
  providers: [InstituteImpersonationResolver],
})
export class InstituteImpersonationModule {}
