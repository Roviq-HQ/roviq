import { Module } from '@nestjs/common';
import { ProfileResolver } from './profile.resolver.ts';
import { ProfileService } from './profile.service.ts';
import { ProfileRepositoryModule } from './repositories/profile-repository.module.ts';

@Module({
  imports: [ProfileRepositoryModule],
  providers: [ProfileService, ProfileResolver],
  exports: [ProfileService],
})
export class ProfileModule {}
