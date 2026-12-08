/**
 * Field resolvers decorating `InstituteModel` with platform-only joined fields
 * (reseller name, group name); null for every other scope.
 *
 * Uses `AdminInstituteLoaders` — a request-scoped DataLoader bundle — so N
 * institutes in a single query issue at most 2 extra DB round-trips total,
 * one batch per field. See `admin-institute.loaders.ts`.
 */
import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { InstituteModel } from '../../institute/management/models/institute.model.ts';
import { AdminInstituteLoaders } from './admin-institute.loaders.ts';

// Guards do not run on field resolvers: each method checks the scope.
@Resolver(() => InstituteModel)
export class AdminInstituteFieldResolver {
  constructor(private readonly loaders: AdminInstituteLoaders) {}

  @ResolveField(() => String, {
    nullable: true,
    description:
      'Reseller display name — joined on resellers.name; batched via DataLoader. Platform only; null for anybody else.',
  })
  async resellerName(
    @Parent() institute: { resellerId?: string | null },
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<string | null> {
    if (user?.scope !== 'platform' || !institute.resellerId) return null;
    return this.loaders.resellerName.load(institute.resellerId);
  }

  @ResolveField(() => String, {
    nullable: true,
    description:
      'Institute group display name — joined on institute_groups.name; batched via DataLoader. Platform only; null for anybody else.',
  })
  async groupName(
    @Parent() institute: { groupId?: string | null },
    @CurrentUser() user: AuthUser | undefined,
  ): Promise<string | null> {
    if (user?.scope !== 'platform' || !institute.groupId) return null;
    return this.loaders.groupName.load(institute.groupId);
  }
}
