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
import { PublishPrivacyNoticeInput } from './dto/publish-privacy-notice.input.ts';
import {
  ActivePrivacyNoticeModel,
  PrivacyNoticeVersionModel,
} from './models/privacy-notice.model.ts';
import { PrivacyNoticeService } from './privacy-notice.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class PrivacyNoticeResolver {
  constructor(private readonly service: PrivacyNoticeService) {}

  // No ability: the notice is addressed to every member of the institute.
  @Query(() => ActivePrivacyNoticeModel, {
    nullable: true,
    description: "The institute's current privacy notice; null when none is published",
  })
  activePrivacyNotice(@CurrentUser() user: AuthUser): Promise<ActivePrivacyNoticeModel | null> {
    assertTenantContext(user);
    return this.service.active(user);
  }

  @Query(() => [PrivacyNoticeVersionModel], {
    description: 'Every version of the privacy notice, newest first',
  })
  @CheckAbility({ action: 'read', subject: 'PrivacyNotice' })
  privacyNotices(@CurrentUser() user: AuthUser): Promise<PrivacyNoticeVersionModel[]> {
    assertTenantContext(user);
    return this.service.versions(user);
  }

  @Mutation(() => ActivePrivacyNoticeModel, {
    description:
      'Publish the next version of the privacy notice. The version in force is retired and stays on the consent records given under it.',
  })
  @CheckAbility({ action: 'create', subject: 'PrivacyNotice' })
  publishPrivacyNotice(
    @Args('input') input: PublishPrivacyNoticeInput,
    @CurrentUser() user: AuthUser,
  ): Promise<ActivePrivacyNoticeModel> {
    assertTenantContext(user);
    return this.service.publish(user, input);
  }
}
