import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { GrievanceFilterInput } from './dto/grievance-filter.input.ts';
import { RaiseGrievanceInput } from './dto/raise-grievance.input.ts';
import { ResolveGrievanceInput } from './dto/resolve-grievance.input.ts';
import { type GrievanceConnectionResult, GrievanceService } from './grievance.service.ts';
import { GrievanceConnection, GrievanceModel, MyGrievanceModel } from './models/grievance.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class GrievanceResolver {
  constructor(private readonly service: GrievanceService) {}

  // No ability on the next two: the rows are the caller's own, found from the token's membership.
  @Mutation(() => MyGrievanceModel, {
    description:
      'Raise a concern about personal data with the institute. A member may have 5 unanswered ones; not available in an impersonation session.',
  })
  raiseGrievance(
    @Args('input') input: RaiseGrievanceInput,
    @CurrentUser() user: AuthUser,
  ): Promise<MyGrievanceModel> {
    assertTenantContext(user);
    return this.service.raise(user, input);
  }

  @Query(() => [MyGrievanceModel], {
    description:
      'The concerns the caller raised, the newest 100, newest first; not available in an impersonation session',
  })
  myGrievances(@CurrentUser() user: AuthUser): Promise<MyGrievanceModel[]> {
    assertTenantContext(user);
    return this.service.listOwn(user);
  }

  @Query(() => GrievanceConnection, {
    description:
      "The institute's grievances, newest first. `first` is capped at 100; not available in an impersonation session.",
  })
  @CheckAbility({ action: 'read', subject: 'Grievance' })
  grievances(
    @CurrentUser() user: AuthUser,
    // Optional, not `| null`: a union emits no class metadata, and the input would go unvalidated.
    @Args('filter', { type: () => GrievanceFilterInput, nullable: true })
    filter?: GrievanceFilterInput,
    @Args('first', { type: () => Int, nullable: true, defaultValue: 25 }) first?: number,
    @Args('after', { type: () => String, nullable: true }) after?: string,
  ): Promise<GrievanceConnectionResult> {
    assertTenantContext(user);
    return this.service.list(user, filter ?? {}, first ?? null, after ?? null);
  }

  @Query(() => GrievanceModel, { description: 'Not available in an impersonation session' })
  @CheckAbility({ action: 'read', subject: 'Grievance' })
  grievance(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<GrievanceModel> {
    assertTenantContext(user);
    return this.service.get(user, id);
  }

  @Mutation(() => GrievanceModel, {
    description: 'OPEN → IN_PROGRESS; not available in an impersonation session',
  })
  @CheckAbility({ action: 'update', subject: 'Grievance' })
  startGrievance(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<GrievanceModel> {
    assertTenantContext(user);
    return this.service.start(user, id);
  }

  @Mutation(() => GrievanceModel, {
    description:
      'Answer a grievance. The answer is final and shown to the member who raised it; not available in an impersonation session.',
  })
  @CheckAbility({ action: 'update', subject: 'Grievance' })
  resolveGrievance(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @Args('input') input: ResolveGrievanceInput,
    @CurrentUser() user: AuthUser,
  ): Promise<GrievanceModel> {
    assertTenantContext(user);
    return this.service.resolve(user, id, input.grievanceAnswerText);
  }
}
