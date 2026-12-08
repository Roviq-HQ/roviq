import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditEmitter } from '@roviq/audit';
import type { DrizzleDB } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { StorageClient } from '@roviq/storage';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { FilePurgeRepository } from '../../../files/file-purge.repository.ts';
import { FileSweeper } from '../../../files/file-sweeper.ts';
import { DataErasureRun } from '../data-erasure-run.ts';
import { erasureExecutionEnabled } from '../data-erasure-switch.ts';
import { ErasureRepository } from '../erasure.repository.ts';
import { RetentionErasureRepository } from '../retention-erasure.repository.ts';
import { RetentionErasure } from '../retention-erasure.ts';
import { createDataErasureActivities } from './data-erasure.activities.ts';
import { DATA_ERASURE_TASK_QUEUE } from './data-erasure.types.ts';
import { dataErasureWorkflowsPath } from './data-erasure.workflows-path.ts';
import { createDataRetentionActivities } from './data-retention.activities.ts';
import {
  DATA_RETENTION_SCHEDULE_ID,
  ensureDataRetentionSchedule,
} from './data-retention.schedule.ts';

/**
 * Runs the erasure of approved requests (ROV-271) and the daily retention job (ROV-172) in this
 * gateway when DATA_ERASURE_WORKER_ENABLED is 'true', and keeps the job's schedule at the current
 * spec. The flag only says whether this gateway runs the worker: a request is erased only while
 * DATA_ERASURE_EXECUTION is 'enabled', and the job touches only institutes that have set a period.
 */
@Injectable()
export class DataErasureWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly storage: StorageClient,
    private readonly eventBus: EventBusService,
    private readonly audit: AuditEmitter,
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
    const sweeper = (origin: 'workflow:data-retention' | 'workflow:data-erasure') =>
      new FileSweeper(
        new FilePurgeRepository(db, origin),
        this.storage,
        new Logger(FileSweeper.name),
      );
    return {
      ...createDataRetentionActivities(
        new RetentionErasure(
          new RetentionErasureRepository(db),
          sweeper('workflow:data-retention'),
          new Logger(RetentionErasure.name),
        ),
      ),
      ...createDataErasureActivities(
        new DataErasureRun({
          repo: new ErasureRepository(db),
          sweeper: sweeper('workflow:data-erasure'),
          eventBus: this.eventBus,
          audit: this.audit,
          executionEnabled: () => erasureExecutionEnabled(this.config),
          logger: new Logger(DataErasureRun.name),
        }),
      ),
    };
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
