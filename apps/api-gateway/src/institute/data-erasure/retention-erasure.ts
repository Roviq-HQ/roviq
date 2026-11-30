import type { LoggerService } from '@nestjs/common';
import type { FileSweeper } from '../../files/file-sweeper';
import type { RetentionErasureRepository } from './retention-erasure.repository';

/** Rows per transaction; a longer list waits for the next batch, so a saved setting never waits long. */
export const RETENTION_BATCH_SIZE = 100;
/** Batches per kind, institute and run; whatever is left waits for the next day. */
export const RETENTION_MAX_BATCHES = 5;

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
    private readonly logger: Pick<LoggerService, 'log'>,
  ) {}

  tenants(): Promise<string[]> {
    return this.repo.tenantsWithRetention();
  }

  async eraseInstitute(tenantId: string, now: Date): Promise<RetentionSummary> {
    const enquiries = await inBatches((limit) => this.repo.eraseEnquiries(tenantId, now, limit));
    const applications = await inBatches((limit) =>
      this.repo.eraseApplications(tenantId, now, limit),
    );
    const files = await this.purgeFiles(tenantId);
    if (enquiries + applications + files > 0) {
      this.logger.log(
        { tenantId },
        `Retention: erased ${enquiries} enquiries and ${applications} applications, removed ${files} files`,
      );
    }
    return { enquiries, applications, files };
  }

  private async purgeFiles(tenantId: string): Promise<number> {
    let removed = 0;
    let after: string | null = null;
    for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch++) {
      const pages = await this.repo.unpurgedPages(tenantId, after, RETENTION_BATCH_SIZE);
      if (pages.length === 0) break;
      // A file another record still uses stays; the sweeper answers it as in use.
      const result = await this.sweeper.purge(pages.map((page) => page.fileId));
      removed += result.removed.length;
      after = pages[pages.length - 1].id;
    }
    return removed;
  }
}

async function inBatches(erase: (limit: number) => Promise<number>): Promise<number> {
  let total = 0;
  for (let batch = 0; batch < RETENTION_MAX_BATCHES; batch++) {
    const erased = await erase(RETENTION_BATCH_SIZE);
    total += erased;
    if (erased < RETENTION_BATCH_SIZE) break;
  }
  return total;
}
