import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { SYSTEM_USER_ID } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { requestContext } from '@roviq/request-context';
import { DeliveryStatsRepository } from '../../repositories/delivery-stats.repository.ts';
import { alertDay, NO_CATEGORY, unconfirmedWindow } from './unconfirmed-deliveries.ts';
import { Clock } from './whatsapp-route.ts';

/** How often the deliveries are read. */
export const UNCONFIRMED_WATCH_INTERVAL_MS = 60_000;

/**
 * Tells the platform when the provider took a sender's WhatsApp messages and never reported them
 * delivered or failed (#689). It only reads and emits: the consumer's dedupe key makes the alert
 * one per sender, category and day, so several instances and a restart alert nobody twice; what
 * this instance already emitted today is remembered only to keep the stream quiet.
 */
@Injectable()
export class UnconfirmedDeliveryWatch implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(UnconfirmedDeliveryWatch.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private emittedDay = '';
  private readonly emitted = new Set<string>();

  constructor(
    private readonly stats: DeliveryStatsRepository,
    private readonly clock: Clock,
    private readonly eventBus: EventBusService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), UNCONFIRMED_WATCH_INTERVAL_MS);
    // The watch never keeps the process alive.
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.check();
    } catch (err) {
      this.logger.error({ err }, 'Could not check for unconfirmed WhatsApp deliveries');
    } finally {
      this.running = false;
    }
  }

  /** One reading; returns how many events it emitted. */
  async check(): Promise<number> {
    const now = this.clock.now();
    const day = alertDay(now);
    if (day !== this.emittedDay) {
      this.emitted.clear();
      this.emittedDay = day;
    }
    const counts = await this.stats.countUnconfirmedWhatsApp(unconfirmedWindow(now));
    let emittedNow = 0;
    for (const { senderId, category, count } of counts) {
      const key = `${senderId}\u0000${category ?? NO_CATEGORY}`;
      if (count <= 0 || this.emitted.has(key)) continue;
      // A timer has no request: the event travels as the system, in a platform context.
      requestContext.run(
        {
          tenantId: null,
          resellerId: null,
          userId: SYSTEM_USER_ID,
          scope: 'platform',
          impersonatorId: null,
          correlationId: randomUUID(),
        },
        () =>
          this.eventBus.emit(EVENT_PATTERNS.NOTIFICATION.MESSAGING_DELIVERIES_UNCONFIRMED, {
            senderId,
            category,
            day,
            count,
            tenantId: null,
          }),
      );
      this.emitted.add(key);
      emittedNow += 1;
    }
    return emittedNow;
  }
}
