import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { pgErrorCode } from '@roviq/database';
import { AuditPartitionRepository } from './repositories/audit-partition.repository.ts';

const MONTHS_AHEAD = 6;
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** The partition functions give up after their lock_timeout; SQLSTATE lock_not_available. */
const LOCK_NOT_AVAILABLE = '55P03';
const BOOT_ATTEMPTS = 5;
const BOOT_RETRY_MS = 2000;

/**
 * Keeps audit_logs monthly partitions ahead of wall-clock time. Boot ensures
 * the current write succeeds; the daily timer covers pods that outlive a
 * month boundary. Mirrored by scripts/db-reset.ts for dev/test DBs — see the
 * partition-maintenance rule in the drizzle-database skill.
 */
@Injectable()
export class AuditPartitionMaintainer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditPartitionMaintainer.name);
  private dailyTimer: NodeJS.Timeout | null = null;

  constructor(private readonly partitions: AuditPartitionRepository) {}

  async onModuleInit(): Promise<void> {
    await this.ensureAtBoot();
    this.dailyTimer = setInterval(() => {
      void this.partitions.ensureMonthsAhead(MONTHS_AHEAD).catch((err) => {
        this.logger.error({ err }, 'Scheduled audit partition ensure failed');
      });
    }, DAILY_INTERVAL_MS);
    this.dailyTimer.unref?.();
  }

  /** A busy database must not stop the app from starting: wait and ask again. */
  private async ensureAtBoot(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.partitions.ensureMonthsAhead(MONTHS_AHEAD);
        return;
      } catch (err) {
        if (pgErrorCode(err) !== LOCK_NOT_AVAILABLE || attempt === BOOT_ATTEMPTS) throw err;
        this.logger.warn(
          `Audit partitions: the tables were locked (attempt ${attempt} of ${BOOT_ATTEMPTS}); trying again`,
        );
        await new Promise((resolve) => setTimeout(resolve, BOOT_RETRY_MS));
      }
    }
  }

  onModuleDestroy(): void {
    if (this.dailyTimer) {
      clearInterval(this.dailyTimer);
      this.dailyTimer = null;
    }
  }
}
