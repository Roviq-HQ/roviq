import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.ts';
import { AuthRepositoryModule } from '../auth/repositories/auth-repository.module.ts';
import { PasskeyResolver } from './passkey.resolver.ts';
import { PasskeyService } from './passkey.service.ts';
import { PasskeyRepositoryModule } from './repositories/passkey-repository.module.ts';

@Module({
  imports: [PasskeyRepositoryModule, AuthRepositoryModule, AuthModule],
  providers: [PasskeyService, PasskeyResolver],
})
export class PasskeyModule {}
