import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DrizzleDB } from '@roviq/database';
import { StorageClient } from '@roviq/storage';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { FilePurgeRepository } from '../../../files/file-purge.repository';
import { FileSweeper } from '../../../files/file-sweeper';
import { RetentionErasure } from '../retention-erasure';
import { RetentionErasureRepository } from '../retention-erasure.repository';
import { DATA_ERASURE_TASK_QUEUE } from './data-erasure.types';
import { dataErasureWorkflowsPath } from './data-erasure.workflows-path';
import { createDataRetentionActivities } from './data-retention.activities';
import { DATA_RETENTION_SCHEDULE_ID, ensureDataRetentionSchedule } from './data-retention.schedule';

/**
 * Runs the daily retention job (ROV-172) in this gateway when DATA_ERASURE_WORKER_ENABLED is
 * 'true', and keeps its schedule at the current spec. The job touches only institutes that have
 * set a period.
 */
@Injectable()
export class DataErasureWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly storage: StorageClient,
  ) {
    super(config, {
      flag: 'DATA_ERASURE_WORKER_ENABLED',
      label: 'Data erasure worker',
      taskQueue: DATA_ERASURE_TASK_QUEUE,
      loggerName: DataErasureWorkerService.name,
      restartDelayMs: EMBEDDED_WORKER_RESTART_DELAY_MS,
    });
  }

  protected createActivities(db: DrizzleDB) {
    const sweeper = new FileSweeper(
      new FilePurgeRepository(db, 'workflow:data-retention'),
      this.storage,
      new Logger(FileSweeper.name),
    );
    return createDataRetentionActivities(
      new RetentionErasure(
        new RetentionErasureRepository(db),
        sweeper,
        new Logger(RetentionErasure.name),
      ),
    );
  }

  protected workflowsPath(): string {
    return dataErasureWorkflowsPath();
  }

  /** The worker keeps serving an existing schedule even when this one cannot be brought up to date. */
  protected override async afterStart(address: string): Promise<void> {
    try {
      await this.ensureSchedule(address);
    } catch (err) {
      this.logger.error(
        { err },
        `Retention schedule ${DATA_RETENTION_SCHEDULE_ID} could not be created or updated`,
      );
    }
  }

  private async ensureSchedule(address: string): Promise<void> {
    const connection = await Connection.connect({ address });
    try {
      await ensureDataRetentionSchedule(new Client({ connection }).schedule, this.logger);
    } finally {
      await connection.close();
    }
  }
}
