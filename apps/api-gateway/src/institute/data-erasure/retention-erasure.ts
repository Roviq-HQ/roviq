import type { LoggerService } from '@nestjs/common';
import type { FileSweeper } from '../../files/file-sweeper.ts';
import type { RetentionErasureRepository } from './retention-erasure.repository.ts';

/** Rows per transaction; a longer list waits for the next batch, so a saved setting never waits long. */
export const RETENTION_BATCH_SIZE = 100;
/** Batches per kind and institute in one attempt; whatever is left waits for the next one. */
export const RETENTION_MAX_BATCHES = 5;
/** Files handled for one institute in one attempt, those another record still uses left out. */
export const RETENTION_MAX_FILES = RETENTION_BATCH_SIZE * RETENTION_MAX_BATCHES;

/** Counts only: nothing that was erased leaves the database. */
export interface RetentionSummary {
  enquiries: number;
  applications: number;
  files: number;
}

/** Erases, in one institute, what is past the periods the institute has set. */
export class RetentionErasure {
  constructor(
    private readonly repo: RetentionErasureRepository,
    private readonly sweeper: Pick<FileSweeper, 'purge'>,
    private readonly logger: Pick<LoggerService, 'log' | 'error'>,
  ) {}

  tenants(): Promise<string[]> {
    return this.repo.tenantsWithRetention();
  }

  /** A kind that fails does not stop the others; the attempt then fails and is retried. */
  async eraseInstitute(tenantId: string, now: Date): Promise<RetentionSummary> {
    const summary: RetentionSummary = { enquiries: 0, applications: 0, files: 0 };
    const failed: string[] = [];
    const attempt = async (kind: keyof RetentionSummary, work: () => Promise<void>) => {
      try {
        await work();
      } catch (err) {
        failed.push(kind);
        this.logger.error({ err, tenantId }, `Retention: ${kind} failed`);
      }
    };
    await attempt('enquiries', () =>
      inBatches(summary, 'enquiries', (limit) => this.repo.eraseEnquiries(tenantId, now, limit)),
    );
    await attempt('applications', () =>
      inBatches(summary, 'applications', (limit) =>
        this.repo.eraseApplications(tenantId, now, limit),
      ),
    );
    await attempt('files', () => this.purgeFiles(tenantId, summary));
    if (summary.enquiries + summary.applications + summary.files > 0) {
      this.logger.log(
        { tenantId },
        `Retention: erased ${summary.enquiries} enquiries and ${summary.applications} applications, removed ${summary.files} files`,
      );
    }
    // Temporal stores the message: it names the kinds and carries no cause.
    if (failed.length > 0) throw new Error(`Retention failed for: ${failed.join(', ')}`);
    return summary;
  }

  private async purgeFiles(tenantId: string, summary: RetentionSummary): Promise<void> {
    let handled = 0;
    let failures = 0;
    let after: string | null = null;
    for (;;) {
      const pages = await this.repo.unpurgedPages(tenantId, after, RETENTION_BATCH_SIZE);
      for (const page of pages) {
        if (handled >= RETENTION_MAX_FILES) break;
        try {
          const result = await this.sweeper.purge([page.fileId]);
          summary.files += result.removed.length;
          // A file another record still uses stays and takes no place of a later one.
          handled += result.inUse.length > 0 ? 0 : 1;
        } catch {
          // The sweeper has logged the file and the reason.
          handled += 1;
          failures += 1;
        }
      }
      if (pages.length < RETENTION_BATCH_SIZE || handled >= RETENTION_MAX_FILES) break;
      after = pages[pages.length - 1].id;
    }
    if (failures > 0) throw new Error(`Could not purge ${failures} files`);
  }
}

async function inBatches(
  summary: RetentionSummary,
  kind: 'enquiries' | 'applications',
  erase: (limit: number) => Promise<number>,
): Promise<void> {
  for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch++) {
    const erased = await erase(RETENTION_BATCH_SIZE);
    summary[kind] += erased;
    if (erased === 0) break;
  }
}
