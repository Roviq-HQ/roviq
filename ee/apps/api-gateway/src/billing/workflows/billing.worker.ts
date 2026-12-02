import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DrizzleDB } from '@roviq/database';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { SubscriptionLapseService } from '../lapse/subscription-lapse.service';
import { createBillingActivities } from './billing.activities';
import { BILLING_TASK_QUEUE, SUBSCRIPTION_LAPSE_SCHEDULE_ID } from './billing.constants';
import { billingWorkflowsPath } from './billing.workflows-path';
import { createSubscriptionLapseActivities } from './subscription-lapse.activities';
import { ensureSubscriptionLapseSchedule } from './subscription-lapse.schedule';

/**
 * Runs the billing automation workflows (ROV-124) in this gateway when BILLING_WORKER_ENABLED is
 * 'true', and keeps the daily subscription lapse schedule at its spec.
 */
@Injectable()
export class BillingWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly lapse: SubscriptionLapseService,
  ) {
    super(config, {
      flag: 'BILLING_WORKER_ENABLED',
      label: 'Billing worker',
      taskQueue: BILLING_TASK_QUEUE,
      loggerName: BillingWorkerService.name,
      restartDelayMs: EMBEDDED_WORKER_RESTART_DELAY_MS,
    });
  }

  protected createActivities(db: DrizzleDB) {
    return { ...createBillingActivities(db), ...createSubscriptionLapseActivities(this.lapse) };
  }

  protected workflowsPath(): string {
    return billingWorkflowsPath();
  }

  /** The worker keeps serving an existing schedule even when this one cannot be updated. */
  protected override async afterStart(address: string): Promise<void> {
    const connection = await Connection.connect({ address });
    try {
      await ensureSubscriptionLapseSchedule(new Client({ connection }).schedule, this.logger);
    } catch (err) {
      throw new Error(
        `Subscription lapse schedule ${SUBSCRIPTION_LAPSE_SCHEDULE_ID} could not be created or updated`,
        { cause: err },
      );
    } finally {
      await connection.close();
    }
  }
}
