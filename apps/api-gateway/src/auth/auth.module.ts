import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuditModule } from '../audit/audit.module.ts';
import { InstituteRoleModule } from '../institute/role/role.module.ts';
import { AuthResolver } from './auth.resolver.ts';
import { AuthService } from './auth.service.ts';
import { AuthEventService } from './auth-event.service.ts';
import { EmailVerificationResolver } from './email-verification.resolver.ts';
import { EmailVerificationService } from './email-verification.service.ts';
import { IdentityService } from './identity.service.ts';
import { ImpersonationResolver } from './impersonation.resolver.ts';
import { ImpersonationService } from './impersonation.service.ts';
import { ImpersonationExpirySweeper } from './impersonation-expiry.sweeper.ts';
import { JwtStrategy } from './jwt.strategy.ts';
import { LoginLockoutService } from './login-lockout.service.ts';
import { PhoneVerificationResolver } from './phone-verification.resolver.ts';
import { AuthRepositoryModule } from './repositories/auth-repository.module.ts';
import { SignInCodeResolver } from './sign-in-code.resolver.ts';
import {
  SIGN_IN_TEST_CODE,
  SignInCodeService,
  signInTestCodeFrom,
} from './sign-in-code.service.ts';
import { WsTicketController } from './ws-ticket.controller.ts';

@Module({
  imports: [
    PassportModule,
    JwtModule.register({}),
    AuthRepositoryModule,
    AuditModule,
    InstituteRoleModule,
  ],
  controllers: [WsTicketController],
  providers: [
    AuthService,
    AuthEventService,
    AuthResolver,
    EmailVerificationService,
    EmailVerificationResolver,
    IdentityService,
    ImpersonationService,
    ImpersonationResolver,
    ImpersonationExpirySweeper,
    JwtStrategy,
    LoginLockoutService,
    PhoneVerificationResolver,
    { provide: SIGN_IN_TEST_CODE, inject: [ConfigService], useFactory: signInTestCodeFrom },
    SignInCodeService,
    SignInCodeResolver,
  ],
  exports: [
    AuthService,
    AuthEventService,
    IdentityService,
    ImpersonationService,
    LoginLockoutService,
  ],
})
export class AuthModule {}
