import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@roviq/auth-backend';
import { CurrentAbility } from '@roviq/casl';
import type { AppAbility, AuthUser } from '@roviq/common-types';
import { InstituteGroupModel } from '../../institute/institute-group/models/institute-group.model.ts';
import type { InstituteGroupRecord } from '../../institute/institute-group/repositories/types.ts';
import { InstituteModel } from '../../institute/management/models/institute.model.ts';
import { ResellerInstituteLoaders } from './reseller-institute.loaders.ts';

// Guards do not run on field resolvers here: the scope is checked in the method.
@Resolver(() => InstituteModel)
export class ResellerInstituteFieldResolver {
  constructor(private readonly loaders: ResellerInstituteLoaders) {}

  @ResolveField(() => InstituteGroupModel, {
    nullable: true,
    description:
      'The group of the institute, for a reseller who may read groups; null for anybody else.',
  })
  async group(
    @Parent() institute: { groupId?: string | null },
    @CurrentUser() user: AuthUser | undefined,
    @CurrentAbility() ability: AppAbility | undefined,
  ): Promise<InstituteGroupRecord | null> {
    if (!institute.groupId || user?.scope !== 'reseller') return null;
    if (!ability?.can('read', 'InstituteGroup')) return null;
    return this.loaders.groupOf(user).load(institute.groupId);
  }
}
