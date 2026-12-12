import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagingTokenCipher } from '@roviq/crypto';
import { AdminMessagingService } from './admin-messaging.service.ts';
import { AdminMessagingRepositoryModule } from './repositories/admin-messaging-repository.module.ts';
import { WhatsAppProviderClient } from './whatsapp-provider-client.ts';

/** The sender service and what it needs, without the GraphQL resolvers: `sender:apply` loads it too. */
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
      provide: WhatsAppProviderClient,
      useFactory: (config: ConfigService) => new WhatsAppProviderClient(config),
      inject: [ConfigService],
    },
    AdminMessagingService,
  ],
  exports: [AdminMessagingRepositoryModule, AdminMessagingService],
})
export class AdminMessagingCoreModule {}
