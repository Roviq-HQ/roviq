import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { DataRetentionService } from './data-retention.service.ts';
import { DataRetentionInput } from './dto/data-retention.input.ts';
import { DataRetentionModel, DataRetentionPreviewModel } from './models/data-retention.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class DataRetentionResolver {
  constructor(private readonly service: DataRetentionService) {}

  @Query(() => DataRetentionModel, {
    description: 'The retention periods of the institute; both null until they are set',
  })
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  dataRetention(@CurrentUser() user: AuthUser): Promise<DataRetentionModel> {
    assertTenantContext(user);
    return this.service.find(user);
  }

  @Query(() => DataRetentionPreviewModel, {
    description: 'Counts what the daily job would erase now under these periods; changes nothing',
  })
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  dataRetentionPreview(
    @Args('input') input: DataRetentionInput,
    @CurrentUser() user: AuthUser,
  ): Promise<DataRetentionPreviewModel> {
    assertTenantContext(user);
    return this.service.preview(user, input);
  }

  @Mutation(() => DataRetentionModel, {
    description:
      'Set both retention periods. Once a day a job erases what is past them, for good; null is off, and nothing is erased after a period is switched off. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  updateDataRetention(
    @Args('input') input: DataRetentionInput,
    @Args('current', {
      description:
        'The periods the form was opened with; others stored now: CONCURRENT_MODIFICATION',
    })
    current: DataRetentionInput,
    @CurrentUser() user: AuthUser,
  ): Promise<DataRetentionModel> {
    assertTenantContext(user);
    return this.service.update(user, input, current);
  }
}
