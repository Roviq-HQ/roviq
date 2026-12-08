import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@roviq/auth-backend';
import { type AuthUser, InstituteStatus } from '@roviq/common-types';
import { InstituteRejectionLoaders } from './institute-rejection.loaders.ts';
import { InstituteModel, InstituteRejectionObject } from './models/institute.model.ts';

// Guards do not run on field resolvers: the scope is checked in the method.
@Resolver(() => InstituteModel)
export class InstituteRejectionFieldResolver {
  constructor(private readonly loaders: InstituteRejectionLoaders) {}

  @ResolveField(() => InstituteRejectionObject, {
    nullable: true,
    description:
      'Why and when the platform rejected the institute. For the platform and the reseller of the institute; null for anybody else and when it was not rejected.',
  })
  async rejection(
    @Parent() institute: { id: string; status?: string },
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<InstituteRejectionObject | null> {
    if (institute.status !== InstituteStatus.REJECTED) return null;
    if (user?.scope !== 'platform' && user?.scope !== 'reseller') return null;
    return this.loaders.rejectionOf(user).load(institute.id);
  }
}
