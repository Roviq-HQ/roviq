import type { LoggerService } from '@nestjs/common';
import { ensureSchedule } from '@roviq/temporal';
import type { ScheduleClient } from '@temporalio/client';
import { BILLING_SCHEDULES, BILLING_TASK_QUEUE } from './billing.constants.ts';

/** Brings every billing schedule to its spec, creating the ones that do not exist. */
export async function ensureBillingSchedules(
  schedules: ScheduleClient,
  logger: Pick<LoggerService, 'log'>,
): Promise<void> {
  for (const { id, workflowType, hour, minute } of BILLING_SCHEDULES) {
    await ensureSchedule(
      schedules,
      id,
      {
        spec: { calendars: [{ hour, minute }] },
        action: { type: 'startWorkflow', workflowType, taskQueue: BILLING_TASK_QUEUE },
        policies: { overlap: 'SKIP', catchupWindow: '24 hours' },
      },
      logger,
    );
  }
}
