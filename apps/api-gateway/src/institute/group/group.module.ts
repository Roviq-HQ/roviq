import { Module } from '@nestjs/common';
import { GroupResolver } from './group.resolver.ts';
import { GroupService } from './group.service.ts';
import { GroupInvalidationHandler } from './group-invalidation.handler.ts';
import { GroupRepositoryModule } from './repositories/group-repository.module.ts';

@Module({
  imports: [GroupRepositoryModule],
  controllers: [GroupInvalidationHandler],
  providers: [GroupService, GroupResolver],
  exports: [GroupService],
})
export class GroupModule {}
