import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser } from '@roviq/common-types';
import { BotService } from './bot.service.ts';
import { CreateBotInput } from './dto/create-bot.input.ts';
import { UpdateBotInput } from './dto/update-bot.input.ts';
import { BotModel } from './models/bot.model.ts';
import { CreateBotResponse } from './models/create-bot-response.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => BotModel)
export class BotResolver {
  constructor(private readonly botService: BotService) {}

  @Mutation(() => CreateBotResponse)
  @CheckAbility({ action: 'create', subject: 'Bot' })
  async createBot(
    @Args('input') input: CreateBotInput,
    @CurrentUser() user: AuthUser,
  ): Promise<CreateBotResponse> {
    assertTenantContext(user);
    return this.botService.createBot(user.tenantId, input, user.userId);
  }

  @Mutation(() => CreateBotResponse)
  @CheckAbility({ action: 'update', subject: 'Bot' })
  async rotateBotApiKey(
    @Args('botId', { type: () => ID }) botId: string,
  ): Promise<CreateBotResponse> {
    return this.botService.rotateBotApiKey(botId);
  }

  @Query(() => [BotModel])
  @CheckAbility({ action: 'read', subject: 'Bot' })
  async listBots(): Promise<BotModel[]> {
    return this.botService.listBots();
  }

  @Mutation(() => BotModel)
  @CheckAbility({ action: 'update', subject: 'Bot' })
  async updateBot(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateBotInput,
  ): Promise<BotModel> {
    return this.botService.updateBot(id, input);
  }

  @Mutation(() => Boolean)
  @CheckAbility({ action: 'delete', subject: 'Bot' })
  async deleteBot(
    @Args('id', { type: () => ID }) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<boolean> {
    assertTenantContext(user);
    return this.botService.deleteBot(id, user.tenantId);
  }
}
