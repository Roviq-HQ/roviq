import { Module } from '@nestjs/common';
import { GroupDrizzleRepository } from './group.drizzle-repository.ts';
import { GroupRepository } from './group.repository.ts';

@Module({
  providers: [{ provide: GroupRepository, useClass: GroupDrizzleRepository }],
  exports: [GroupRepository],
})
export class GroupRepositoryModule {}
