import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { requestContext } from '@roviq/request-context';
import { deliveryCanaryWhatsApp } from '../types/delivery-canary.type.ts';
import { signInCodeWhatsApp } from '../types/secret.types.ts';
import { DeliveryCanary } from './delivery-canary.service.ts';

/** The templates a WhatsApp canary is sent with: their approval is the moment to test them. */
const CANARY_TEMPLATE_NAMES: readonly string[] = [
  deliveryCanaryWhatsApp.name,
  signInCodeWhatsApp.name,
];

/**
 * Asks for a WhatsApp canary at the moments a sender changes (#689): a sender registered or its
 * token replaced (its templates are synced then), and a canary template approved. It travels the
 * same path as the schedule's request. With the canary off, or WhatsApp not among its channels,
 * nothing is asked.
 */
@Injectable()
export class CanarySelfTest {
  private readonly logger = new Logger(CanarySelfTest.name);

  constructor(
    private readonly canary: DeliveryCanary,
    private readonly eventBus: EventBusService,
  ) {}

  /** A template of this name was approved. */
  templateApproved(name: string): void {
    if (CANARY_TEMPLATE_NAMES.includes(name)) this.request();
  }

  request(): void {
    const settings = this.canary.settings;
    if (settings === null || !settings.channels.includes('WHATSAPP')) return;
    try {
      requestContext.run(
        {
          tenantId: null,
          resellerId: null,
          userId: settings.userId,
          scope: 'platform',
          impersonatorId: null,
          correlationId: randomUUID(),
        },
        () =>
          this.eventBus.emit(EVENT_PATTERNS.NOTIFICATION.CANARY_REQUESTED, {
            channel: 'WHATSAPP',
            requestedAt: new Date().toISOString(),
            tenantId: null,
          }),
      );
    } catch (err) {
      // A self-test that cannot be asked for must not fail the sync or the webhook call.
      this.logger.error({ err }, 'Could not request the WhatsApp self-test');
    }
  }
}
