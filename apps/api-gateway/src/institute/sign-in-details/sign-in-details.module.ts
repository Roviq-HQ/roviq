import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { SignInDetailsService } from './sign-in-details.service.ts';

@Module({
  imports: [AuthModule],
  providers: [SignInDetailsService],
  exports: [SignInDetailsService],
})
export class SignInDetailsModule {}
