/**
 * Scope-agnostic field resolvers for `InstituteModel`.
 *
 * These `@ResolveField` handlers run for whichever scope fetched the parent
 * institute. Reseller and platform parents come only from queries already
 * scoped to that caller; an institute caller may only resolve its own.
 */
import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { InstituteService } from './institute.service.ts';
import { InstituteModel } from './models/institute.model.ts';
import { InstituteAffiliationModel } from './models/institute-affiliation.model.ts';
import { InstituteBrandingModel } from './models/institute-branding.model.ts';
import { InstituteConfigModel } from './models/institute-config.model.ts';
import { InstituteIdentifierModel } from './models/institute-identifier.model.ts';

// Guards do not run on field resolvers: each method checks the caller.
@Resolver(() => InstituteModel)
export class InstituteFieldResolver {
  constructor(private readonly instituteService: InstituteService) {}

  @ResolveField(() => InstituteBrandingModel, { nullable: true })
  async branding(@Parent() institute: { id: string }, @CurrentUser() user: AuthUser) {
    assertReadable(user, institute.id);
    return this.instituteService.findBranding(institute.id);
  }

  @ResolveField(() => InstituteConfigModel, { nullable: true })
  async config(@Parent() institute: { id: string }, @CurrentUser() user: AuthUser) {
    assertReadable(user, institute.id);
    return this.instituteService.findConfig(institute.id);
  }

  @ResolveField(() => [InstituteIdentifierModel], { nullable: true })
  async identifiers(@Parent() institute: { id: string }, @CurrentUser() user: AuthUser) {
    assertReadable(user, institute.id);
    return this.instituteService.findIdentifiers(institute.id);
  }

  @ResolveField(() => [InstituteAffiliationModel], { nullable: true })
  async affiliations(@Parent() institute: { id: string }, @CurrentUser() user: AuthUser) {
    assertReadable(user, institute.id);
    return this.instituteService.findAffiliations(institute.id);
  }
}

function assertReadable(user: AuthUser, instituteId: string): void {
  if (user.scope === 'institute' && user.tenantId !== instituteId) {
    throw new BusinessException(ErrorCode.FORBIDDEN, 'Institute not accessible');
  }
}
