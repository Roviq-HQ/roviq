import { Module } from '@nestjs/common';
import { BotResolver } from './bot.resolver.ts';
import { BotService } from './bot.service.ts';
import { BotProfileRepositoryModule } from './repositories/bot-profile-repository.module.ts';

@Module({
  imports: [BotProfileRepositoryModule],
  providers: [BotService, BotResolver],
})
export class BotModule {}
