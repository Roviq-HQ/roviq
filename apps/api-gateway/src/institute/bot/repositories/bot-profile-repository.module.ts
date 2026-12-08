import { Module } from '@nestjs/common';
import { BotProfileDrizzleRepository } from './bot-profile.drizzle-repository.ts';
import { BotProfileRepository } from './bot-profile.repository.ts';

@Module({
  providers: [{ provide: BotProfileRepository, useClass: BotProfileDrizzleRepository }],
  exports: [BotProfileRepository],
})
export class BotProfileRepositoryModule {}
