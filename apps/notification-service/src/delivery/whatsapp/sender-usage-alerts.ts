import { Injectable, Logger } from '@nestjs/common';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { SenderUsageRepository } from '../../repositories/sender-usage.repository';
import { usageDay } from './usage-levels';
import { Clock, DAY_MS } from './whatsapp-route';

/**
 * Tells the platform as a sender nears its daily limit (ROV-331). Runs beside the send, never
 * in its way: the caller does not wait, and a failure is logged. While one check of a sender
 * runs, further messages ask for one more check after it instead of one each.
 */
@Injectable()
export class SenderUsageAlerts {
  private readonly logger = new Logger(SenderUsageAlerts.name);
  private readonly running = new Map<string, { again: boolean; done: Promise<void> }>();

  constructor(
    private readonly usage: SenderUsageRepository,
    private readonly clock: Clock,
    private readonly eventBus: EventBusService,
  ) {}

  /** Call after the SENT row of a message is stored; returns at once and never throws. */
  afterSent(senderId: string, tenantId: string | null): void {
    const key = `${senderId}:${tenantId ?? ''}`;
    const current = this.running.get(key);
    if (current) {
      current.again = true;
      return;
    }
    const job = { again: false, done: Promise.resolve() };
    this.running.set(key, job);
    job.done = this.run(senderId, tenantId, job).finally(() => this.running.delete(key));
  }

  /** Resolves when no check is running. */
  async settled(): Promise<void> {
    while (this.running.size > 0) {
      await Promise.all([...this.running.values()].map((job) => job.done));
    }
  }

  private async run(
    senderId: string,
    tenantId: string | null,
    job: { again: boolean },
  ): Promise<void> {
    do {
      job.again = false;
      try {
        await this.check(senderId, tenantId);
      } catch (err) {
        this.logger.error({ err, senderId, tenantId }, "Could not check a sender's daily usage");
      }
    } while (job.again);
  }

  private async check(senderId: string, tenantId: string | null): Promise<void> {
    const now = this.clock.now();
    const day = usageDay(now);
    const claimed = await this.usage.claimReachedLevels({
      senderId,
      tenantId,
      since: new Date(now.getTime() - DAY_MS),
      day,
    });
    for (const { instituteId, threshold, sent, cap } of claimed) {
      this.eventBus.emit(EVENT_PATTERNS.NOTIFICATION.MESSAGING_SENDER_USAGE_REACHED, {
        senderId,
        instituteId,
        day,
        threshold,
        sent,
        cap,
        tenantId: null,
      });
    }
  }
}
