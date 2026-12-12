import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { EVENT_PATTERNS, eventPayloadSchemas } from '@roviq/nats-jetstream';
import { CanarySelfTest } from '../services/canary-self-test.service.ts';
import { TemplateSyncStarter } from '../services/template-sync-starter.service.ts';

/** The gateway's request to sync a provider account's WhatsApp templates (ROV-333). */
@Controller()
export class TemplateSyncListener {
  constructor(
    private readonly starter: TemplateSyncStarter,
    private readonly selfTest: CanarySelfTest,
  ) {}

  @EventPattern(EVENT_PATTERNS.NOTIFICATION.WHATSAPP_TEMPLATES_SYNC_REQUESTED, {
    stream: 'NOTIFICATION',
    durable: 'notification-template-sync',
  })
  async handle(@Payload() data: unknown): Promise<void> {
    const { providerAccountId } =
      eventPayloadSchemas[EVENT_PATTERNS.NOTIFICATION.WHATSAPP_TEMPLATES_SYNC_REQUESTED].parse(
        data,
      );
    // A run in progress reads the list once more; a redelivery costs one more reading.
    await this.starter.start(providerAccountId);
    // A sender was registered or its token replaced: prove each category still arrives (#689).
    this.selfTest.request();
  }
}
