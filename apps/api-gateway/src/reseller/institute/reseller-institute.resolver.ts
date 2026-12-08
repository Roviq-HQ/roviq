import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AuditInstitute } from '@roviq/audit';
import {
  assertResellerContext,
  CurrentUser,
  GqlAuthGuard,
  ResellerScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { AcademicTreeModel } from '../../institute/management/models/academic-tree.model.ts';
import { InstituteModel } from '../../institute/management/models/institute.model.ts';
import { InstituteConnection } from '../../institute/management/models/institute-connection.model.ts';
import { InstituteStatisticsModel } from '../../institute/management/models/institute-statistics.model.ts';
import { ResellerCreateInstituteRequestInput } from './dto/reseller-create-institute-request.input.ts';
import { ResellerInstituteFilterInput } from './dto/reseller-institute-filter.input.ts';
import { ResellerInstituteService } from './reseller-institute.service.ts';

// SECURITY: every id argument must pass through a *ByReseller lookup before any write (ROV-290).
@UseGuards(GqlAuthGuard, ResellerScopeGuard, AbilityGuard)
@Resolver(() => InstituteModel)
export class ResellerInstituteResolver {
  constructor(private readonly resellerInstituteService: ResellerInstituteService) {}

  @Mutation(() => InstituteModel)
  @CheckAbility({ action: 'create', subject: 'Institute' })
  async resellerCreateInstituteRequest(@Args('input') input: ResellerCreateInstituteRequestInput) {
    return this.resellerInstituteService.createRequest(input);
  }

  @Query(() => InstituteConnection, {
    description: "The reseller's own institutes, oldest first, matching every filter given.",
  })
  @CheckAbility({ action: 'read', subject: 'Institute' })
  async resellerListInstitutes(
    @Args('filter', { nullable: true }) filter?: ResellerInstituteFilterInput,
  ) {
    return this.resellerInstituteService.list(filter ?? {});
  }

  @Query(() => InstituteModel)
  @CheckAbility({ action: 'read', subject: 'Institute' })
  async resellerGetInstitute(@Args('id', { type: () => ID }) id: string) {
    return this.resellerInstituteService.findById(id);
  }

  @Query(() => AcademicTreeModel, {
    description:
      'Standards, sections and subjects of one of the reseller’s institutes, read-only. Names no person.',
  })
  @CheckAbility({ action: 'read', subject: 'Standard' })
  async resellerInstituteAcademicTree(
    @CurrentUser() user: AuthUser,
    @Args('instituteId', { type: () => ID }) instituteId: string,
  ) {
    assertResellerContext(user);
    return this.resellerInstituteService.getAcademicTree(user, instituteId);
  }

  @AuditInstitute('id')
  @Mutation(() => InstituteModel)
  @CheckAbility({ action: 'suspend', subject: 'Institute' })
  async resellerSuspendInstitute(
    @Args('id', { type: () => ID }) id: string,
    @Args('reason', { nullable: true }) reason?: string,
  ) {
    return this.resellerInstituteService.suspend(id, reason);
  }

  @AuditInstitute('id')
  @Mutation(() => InstituteModel)
  @CheckAbility({ action: 'activate', subject: 'Institute' })
  async resellerReactivateInstitute(@Args('id', { type: () => ID }) id: string) {
    return this.resellerInstituteService.reactivate(id);
  }

  @Query(() => InstituteStatisticsModel)
  @CheckAbility({ action: 'view_statistics', subject: 'Institute' })
  async resellerInstituteStatistics() {
    return this.resellerInstituteService.getStatistics();
  }
}
