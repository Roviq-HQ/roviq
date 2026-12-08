import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagingTokenCipher } from '@roviq/crypto';
import { AccountEventLoaders } from './account-event.loaders.ts';
import { AdminMessagingResolver } from './admin-messaging.resolver.ts';
import { AdminMessagingService } from './admin-messaging.service.ts';
import { AdminMessagingSenderFieldResolver } from './admin-messaging-sender-field.resolver.ts';
import { AdminMessagingRepositoryModule } from './repositories/admin-messaging-repository.module.ts';
import { WhatsAppAccountCheck } from './whatsapp-account-check.ts';

@Module({
  imports: [AdminMessagingRepositoryModule],
  providers: [
    {
      provide: MessagingTokenCipher,
      useFactory: (config: ConfigService) =>
        new MessagingTokenCipher(config.getOrThrow<string>('MESSAGING_ENCRYPTION_KEY')),
      inject: [ConfigService],
    },
    {
      provide: WhatsAppAccountCheck,
      useFactory: (config: ConfigService) => new WhatsAppAccountCheck(config),
      inject: [ConfigService],
    },
    AdminMessagingService,
    AdminMessagingResolver,
    AdminMessagingSenderFieldResolver,
    AccountEventLoaders,
  ],
})
export class AdminMessagingModule {}
