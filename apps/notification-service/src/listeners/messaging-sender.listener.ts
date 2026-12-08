import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload } from '@nestjs/microservices';
import { EVENT_PATTERNS, eventPayloadSchemas, JetStreamContext } from '@roviq/nats-jetstream';
import { SenderUsageRepository } from '../repositories/sender-usage.repository.ts';
import { NotificationDispatcher } from '../services/notification-dispatcher.service.ts';
import { PLATFORM_AUDIENCE, sourceOf } from '../services/recipient-resolver.service.ts';

/**
 * A sender, or one institute's share of the platform's, reached a level of its daily limit:
 * tells the platform users who manage senders (ROV-331). The level is recorded first, so the
 * senders stop emitting it, and the dispatch follows whether or not it was recorded before: a
 * redelivery after a failed dispatch sends, and the dedupe key (the level itself) keeps a
 * repeated event from alerting anyone twice. Only a level below a recorded one is dropped.
 */
@Controller()
export class MessagingSenderListener {
  private readonly logger = new Logger(MessagingSenderListener.name);

  constructor(
    private readonly dispatcher: NotificationDispatcher,
    private readonly usage: SenderUsageRepository,
  ) {}

  @EventPattern<string>(EVENT_PATTERNS.NOTIFICATION.MESSAGING_SENDER_USAGE_REACHED, {
    stream: 'NOTIFICATION',
    durable: 'notification-messaging-sender',
  })
  async handleUsageReached(@Payload() data: unknown, @Ctx() ctx: JetStreamContext): Promise<void> {
    const event =
      eventPayloadSchemas[EVENT_PATTERNS.NOTIFICATION.MESSAGING_SENDER_USAGE_REACHED].parse(data);
    const { senderId, instituteId, day, threshold, sent, cap } = event;
    const details = await this.usage.findDetails(senderId, instituteId);
    if (!details) {
      this.logger.warn({ senderId }, 'Sender not found; usage alert not sent');
      return;
    }
    if (!(await this.usage.recordLevel({ senderId, instituteId, day, threshold }))) return;
    const recipients = await this.usage.findManagers();
    if (recipients.length === 0) {
      this.logger.warn({ senderId }, 'No platform user manages senders; usage alert not sent');
      return;
    }
    await this.dispatcher.dispatch({
      message: {
        type: 'MESSAGING_SENDER_USAGE',
        params: { senderId, ...details, threshold, sent, cap },
      },
      audience: PLATFORM_AUDIENCE,
      recipients,
      recipientsRef: null,
      source: sourceOf(ctx),
      dedupeKey: `sender-usage:${senderId}:${instituteId ?? 'sender'}:${day}:${threshold}`,
      inApp: true,
      readingEndsFlow: false,
    });
  }
}
