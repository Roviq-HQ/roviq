import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { assertPlatformContext, CurrentUser, PlatformScope } from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator.ts';
import { AdminMessagingService } from './admin-messaging.service.ts';
import {
  FindMessagingSenderNumbersInput,
  RegisterMessagingSenderInput,
  RotateMessagingSenderTokenArgs,
  UpdateMessagingSenderInput,
  UsageMonthArgs,
} from './dto/messaging-sender.dto.ts';
import {
  AdminMessagingSender,
  AdminMessagingSenderCandidate,
  AdminMessagingTemplate,
  AdminSmsUsageRow,
  AdminWhatsAppUsageRow,
} from './models/admin-messaging-sender.model.ts';
import type {
  MessagingSenderCandidate,
  MessagingSenderRecord,
  SmsUsageRecord,
  WhatsAppUsageRecord,
} from './repositories/types.ts';

@PlatformScope()
@Resolver(() => AdminMessagingSender)
export class AdminMessagingResolver {
  constructor(private readonly service: AdminMessagingService) {}

  @Query(() => [AdminMessagingSender], {
    description: "Every live WhatsApp sender, the platform's first.",
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'read', subject: 'MessagingSender' })
  adminMessagingSenders(@CurrentUser() user: AuthUser): Promise<MessagingSenderRecord[]> {
    assertPlatformContext(user);
    return this.service.list(user);
  }

  @Mutation(() => AdminMessagingSender, {
    description:
      "Registers the platform's WhatsApp sender, or an institute's own, with its access token. One live sender per institute (and one for the platform); a provider number is registered once.",
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'create', subject: 'MessagingSender' })
  adminRegisterMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('input') input: RegisterMessagingSenderInput,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.register(user, input);
  }

  @Mutation(() => [AdminMessagingSenderCandidate], {
    description:
      'Asks the provider which WhatsApp numbers an access token may send from, to register one as a sender. A mutation so the token travels in the request body; nothing is stored. MESSAGING_ACCOUNT_ID_NEEDED: the provider would not say which accounts the token is for, call again with providerNumberId (the account is found from the number) or with providerAccountId.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'create', subject: 'MessagingSender' })
  @RateLimit('messagingProvider')
  adminFindMessagingSenderNumbers(
    @CurrentUser() user: AuthUser,
    @Args('input') input: FindMessagingSenderNumbersInput,
  ): Promise<MessagingSenderCandidate[]> {
    assertPlatformContext(user);
    return this.service.findNumbers(user, input);
  }

  @Mutation(() => AdminMessagingSender, {
    description: 'Changes the number shown, the caps or the messages per second.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  adminUpdateMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateMessagingSenderInput,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.update(user, id, input);
  }

  @Mutation(() => AdminMessagingSender, {
    description: "Replaces the sender's access token. The old token stops being used at once.",
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  adminRotateMessagingSenderToken(
    @CurrentUser() user: AuthUser,
    @Args() args: RotateMessagingSenderTokenArgs,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.rotateToken(user, args.id, args.accessToken);
  }

  @Query(() => [AdminMessagingTemplate], {
    description:
      "The code's WhatsApp templates at the sender's provider account, with what the provider decided about each (ROV-333).",
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'read', subject: 'MessagingSender' })
  async adminMessagingTemplates(
    @CurrentUser() user: AuthUser,
    @Args('senderId', { type: () => ID }) senderId: string,
  ): Promise<AdminMessagingTemplate[]> {
    assertPlatformContext(user);
    const rows = await this.service.templates(user, senderId);
    return rows.map((r) => ({
      ...r,
      sendable: r.status === 'APPROVED' && r.approvedCategory === r.declaredCategory,
    }));
  }

  @Mutation(() => Boolean, {
    description:
      "Submits the code's missing WhatsApp templates to the sender's provider account and refreshes their state, in the notification service. Returns at once; the panel shows the result as it arrives.",
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  async adminSyncWhatsAppTemplates(
    @CurrentUser() user: AuthUser,
    @Args('senderId', { type: () => ID }) senderId: string,
  ): Promise<boolean> {
    assertPlatformContext(user);
    await this.service.syncTemplates(user, senderId);
    return true;
  }

  @Mutation(() => AdminMessagingSender, { description: 'ACTIVE → PAUSED: nothing is sent.' })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  adminPauseMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.pause(user, id);
  }

  @Mutation(() => AdminMessagingSender, {
    description:
      'PAUSED or BLOCKED → ACTIVE: the sender sends again at once; its paused state and slowed rate in the notification service are cleared.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  adminActivateMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.activate(user, id);
  }

  @Mutation(() => AdminMessagingSender, {
    description: 'ACTIVE or PAUSED → BLOCKED: the provider restricted the number.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'update', subject: 'MessagingSender' })
  adminBlockMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<MessagingSenderRecord> {
    assertPlatformContext(user);
    return this.service.block(user, id);
  }

  @Mutation(() => Boolean, {
    description:
      'Deletes the sender and its access token. Its institute (or the platform) may then register a new one.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'delete', subject: 'MessagingSender' })
  async adminDeleteMessagingSender(
    @CurrentUser() user: AuthUser,
    @Args('id', { type: () => ID }) id: string,
  ): Promise<boolean> {
    assertPlatformContext(user);
    await this.service.delete(user, id);
    return true;
  }

  @Query(() => [AdminWhatsAppUsageRow], {
    description:
      'WhatsApp messages the provider accepted (status SENT) in one calendar month, counted in India time (Asia/Kolkata), one row per institute and template category.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'read', subject: 'MessagingSender' })
  adminWhatsAppUsage(
    @CurrentUser() user: AuthUser,
    @Args() args: UsageMonthArgs,
  ): Promise<WhatsAppUsageRecord[]> {
    assertPlatformContext(user);
    return this.service.whatsAppUsage(user, args.month);
  }

  @Query(() => [AdminSmsUsageRow], {
    description:
      'SMS messages the provider accepted (status SENT) in one calendar month, counted in India time (Asia/Kolkata), one row per institute and notification type.',
  })
  @UseGuards(AbilityGuard)
  @CheckAbility({ action: 'read', subject: 'MessagingSender' })
  adminSmsUsage(
    @CurrentUser() user: AuthUser,
    @Args() args: UsageMonthArgs,
  ): Promise<SmsUsageRecord[]> {
    assertPlatformContext(user);
    return this.service.smsUsage(user, args.month);
  }
}
