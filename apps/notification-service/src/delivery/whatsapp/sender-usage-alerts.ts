import { type BeforeApplicationShutdown, Injectable, Logger } from '@nestjs/common';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { SenderUsageRepository } from '../../repositories/sender-usage.repository.ts';
import { usageDay } from './usage-levels.ts';
import { Clock, DAY_MS } from './whatsapp-route.ts';

/** How long a shutdown waits for the checks in flight; the next send checks again anyway. */
export const USAGE_SHUTDOWN_WAIT_MS = 2_000;

interface Job {
  /** Institutes whose messages wait for the next check; null for a platform or reseller message. */
  waiting: Set<string | null>;
  done: Promise<void>;
}

/**
 * Tells the platform as a sender nears its daily limit (ROV-331). Runs beside the send, never
 * in its way: the caller does not wait, and a failure is logged. One check of a sender runs at
 * a time; what comes meanwhile is collected for one more check. It only reads and emits: the
 * level is recorded by the event's consumer, so a lost event is emitted again by the next check.
 */
@Injectable()
export class SenderUsageAlerts implements BeforeApplicationShutdown {
  private readonly logger = new Logger(SenderUsageAlerts.name);
  private readonly jobs = new Map<string, Job>();

  constructor(
    private readonly usage: SenderUsageRepository,
    private readonly clock: Clock,
    private readonly eventBus: EventBusService,
  ) {}

  /**
   * Call after the SENT row of a message is stored, and when a full sender refused one: at the
   * limit no SENT row follows. Returns at once and never throws.
   */
  check(senderId: string, tenantId: string | null): void {
    const running = this.jobs.get(senderId);
    if (running) {
      running.waiting.add(tenantId);
      return;
    }
    const job: Job = { waiting: new Set([tenantId]), done: Promise.resolve() };
    this.jobs.set(senderId, job);
    job.done = this.run(senderId, job);
  }

  /** Resolves when no check is running. */
  async settled(): Promise<void> {
    while (this.jobs.size > 0) {
      await Promise.all([...this.jobs.values()].map((job) => job.done));
    }
  }

  /** The worker has stopped and the database and NATS are still open. */
  async beforeApplicationShutdown(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const cap = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, USAGE_SHUTDOWN_WAIT_MS);
    });
    await Promise.race([this.settled(), cap]);
    clearTimeout(timer);
  }

  private async run(senderId: string, job: Job): Promise<void> {
    while (job.waiting.size > 0) {
      const tenantIds = [...job.waiting];
      job.waiting.clear();
      try {
        await this.emitReached(senderId, tenantIds);
      } catch (err) {
        this.logger.error({ err, senderId }, "Could not check a sender's daily usage");
      }
    }
    // In the same turn as the last look at `waiting`: a message after it starts a new job.
    this.jobs.delete(senderId);
  }

  private async emitReached(senderId: string, tenantIds: (string | null)[]): Promise<void> {
    const now = this.clock.now();
    const day = usageDay(now);
    const reached = await this.usage.findNewlyReached({
      senderId,
      instituteIds: tenantIds.filter((id) => id !== null),
      since: new Date(now.getTime() - DAY_MS),
      day,
    });
    for (const { instituteId, threshold, sent, cap } of reached) {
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
