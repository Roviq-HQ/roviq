import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import { CreateStandardInput } from './dto/create-standard.input.ts';
import { UpdateStandardInput } from './dto/update-standard.input.ts';
import { StandardModel } from './models/standard.model.ts';
import type { StandardRecord } from './repositories/types.ts';
import { StandardService } from './standard.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => StandardModel)
export class StandardResolver {
  constructor(private readonly standardService: StandardService) {}

  @Query(() => [StandardModel])
  @CheckAbility({ action: 'read', subject: 'Standard' })
  async standards(
    @Args('academicYearId', {
      type: () => ID,
      nullable: true,
      description: 'Defaults to the active academic year when omitted.',
    })
    academicYearId?: string | null,
  ): Promise<StandardRecord[]> {
    return this.standardService.findByAcademicYear(academicYearId);
  }

  @Query(() => StandardModel)
  @CheckAbility({ action: 'read', subject: 'Standard' })
  async standard(@Args('id', { type: () => ID }) id: string): Promise<StandardRecord> {
    return this.standardService.findById(id);
  }

  @Mutation(() => StandardModel)
  @CheckAbility({ action: 'create', subject: 'Standard' })
  async createStandard(@Args('input') input: CreateStandardInput): Promise<StandardRecord> {
    return this.standardService.create(input);
  }

  @Mutation(() => StandardModel)
  @CheckAbility({ action: 'update', subject: 'Standard' })
  async updateStandard(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateStandardInput,
  ): Promise<StandardRecord> {
    return this.standardService.update(id, input);
  }

  @Mutation(() => Boolean)
  @CheckAbility({ action: 'delete', subject: 'Standard' })
  async deleteStandard(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    return this.standardService.delete(id);
  }
}
