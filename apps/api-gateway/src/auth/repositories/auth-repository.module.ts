import { Module } from '@nestjs/common';
import { AuthEventDrizzleRepository } from './auth-event.drizzle-repository.ts';
import { AuthEventRepository } from './auth-event.repository.ts';
import { IdentityDrizzleRepository } from './identity.drizzle-repository.ts';
import { IdentityRepository } from './identity.repository.ts';
import { ImpersonationDrizzleRepository } from './impersonation.drizzle-repository.ts';
import { ImpersonationRepository } from './impersonation.repository.ts';
import { MembershipDrizzleRepository } from './membership.drizzle-repository.ts';
import { MembershipRepository } from './membership.repository.ts';
import { PlatformMembershipDrizzleRepository } from './platform-membership.drizzle-repository.ts';
import { PlatformMembershipRepository } from './platform-membership.repository.ts';
import { RefreshTokenDrizzleRepository } from './refresh-token.drizzle-repository.ts';
import { RefreshTokenRepository } from './refresh-token.repository.ts';
import { ResellerMembershipDrizzleRepository } from './reseller-membership.drizzle-repository.ts';
import { ResellerMembershipRepository } from './reseller-membership.repository.ts';
import { SignInCodeDrizzleRepository } from './sign-in-code.drizzle-repository.ts';
import { SignInCodeRepository } from './sign-in-code.repository.ts';
import { UserDrizzleRepository } from './user.drizzle-repository.ts';
import { UserRepository } from './user.repository.ts';

@Module({
  providers: [
    { provide: UserRepository, useClass: UserDrizzleRepository },
    { provide: MembershipRepository, useClass: MembershipDrizzleRepository },
    { provide: PlatformMembershipRepository, useClass: PlatformMembershipDrizzleRepository },
    { provide: ResellerMembershipRepository, useClass: ResellerMembershipDrizzleRepository },
    { provide: RefreshTokenRepository, useClass: RefreshTokenDrizzleRepository },
    { provide: IdentityRepository, useClass: IdentityDrizzleRepository },
    { provide: ImpersonationRepository, useClass: ImpersonationDrizzleRepository },
    { provide: AuthEventRepository, useClass: AuthEventDrizzleRepository },
    { provide: SignInCodeRepository, useClass: SignInCodeDrizzleRepository },
  ],
  exports: [
    UserRepository,
    MembershipRepository,
    PlatformMembershipRepository,
    ResellerMembershipRepository,
    RefreshTokenRepository,
    IdentityRepository,
    ImpersonationRepository,
    AuthEventRepository,
    SignInCodeRepository,
  ],
})
export class AuthRepositoryModule {}
