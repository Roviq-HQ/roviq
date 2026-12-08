import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DrizzleDB } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { SubscriptionLapseService } from '../lapse/subscription-lapse.service.ts';
import { createBillingActivities } from './billing.activities.ts';
import { BILLING_TASK_QUEUE } from './billing.constants.ts';
import { ensureBillingSchedules } from './billing.schedules.ts';
import { billingWorkflowsPath } from './billing.workflows-path.ts';
import { createSubscriptionLapseActivities } from './subscription-lapse.activities.ts';

/**
 * Runs the billing automation workflows (ROV-124) in this gateway when BILLING_WORKER_ENABLED is
 * 'true', and keeps the daily billing schedules at their specs.
 */
@Injectable()
export class BillingWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly lapse: SubscriptionLapseService,
    private readonly eventBus: EventBusService,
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
    return {
      ...createBillingActivities(db, this.eventBus),
      ...createSubscriptionLapseActivities(this.lapse),
    };
  }

  protected workflowsPath(): string {
    return billingWorkflowsPath();
  }

  /** The worker keeps serving the existing schedules even when one cannot be updated. */
  protected override async afterStart(address: string): Promise<void> {
    const connection = await Connection.connect({ address });
    try {
      await ensureBillingSchedules(new Client({ connection }).schedule, this.logger);
    } catch (err) {
      throw new Error('A billing schedule could not be created or updated', { cause: err });
    } finally {
      await connection.close();
    }
  }
}
