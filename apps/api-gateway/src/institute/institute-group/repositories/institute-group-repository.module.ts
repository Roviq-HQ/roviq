import { Module } from '@nestjs/common';
import { InstituteGroupDrizzleRepository } from './institute-group.drizzle-repository.ts';
import { InstituteGroupRepository } from './institute-group.repository.ts';

@Module({
  providers: [{ provide: InstituteGroupRepository, useClass: InstituteGroupDrizzleRepository }],
  exports: [InstituteGroupRepository],
})
export class InstituteGroupRepositoryModule {}
