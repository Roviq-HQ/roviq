import { Module } from '@nestjs/common';
import { ProfileDrizzleRepository } from './profile.drizzle-repository.ts';
import { ProfileRepository } from './profile.repository.ts';

@Module({
  providers: [{ provide: ProfileRepository, useClass: ProfileDrizzleRepository }],
  exports: [ProfileRepository],
})
export class ProfileRepositoryModule {}
