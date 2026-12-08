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
import { UpdateNotificationConfigInput } from './dto/update-notification-config.input.ts';
import { NotificationConfigModel } from './models/notification-config.model.ts';
import { NotificationConfigService } from './notification-config.service.ts';
import type { NotificationConfigRecord } from './repositories/types.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class NotificationConfigResolver {
  constructor(private readonly notificationConfigService: NotificationConfigService) {}

  @Query(() => [NotificationConfigModel])
  @CheckAbility({ action: 'read', subject: 'Institute' })
  async notificationConfigs(): Promise<NotificationConfigRecord[]> {
    return this.notificationConfigService.findAll();
  }

  @Mutation(() => NotificationConfigModel)
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  async updateNotificationConfig(
    @Args('input') input: UpdateNotificationConfigInput,
    @CurrentUser() user: AuthUser,
  ): Promise<NotificationConfigRecord> {
    assertTenantContext(user);
    return this.notificationConfigService.update(user.tenantId, input);
  }
}
