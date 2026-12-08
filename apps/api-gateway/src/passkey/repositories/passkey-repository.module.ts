import { Module } from '@nestjs/common';
import { AuthProviderDrizzleRepository } from './auth-provider.drizzle-repository.ts';
import { AuthProviderRepository } from './auth-provider.repository.ts';

@Module({
  providers: [{ provide: AuthProviderRepository, useClass: AuthProviderDrizzleRepository }],
  exports: [AuthProviderRepository],
})
export class PasskeyRepositoryModule {}
