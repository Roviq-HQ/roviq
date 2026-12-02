import type { LoggerService } from '@nestjs/common';
import { ensureSchedule } from '@roviq/temporal';
import type { ScheduleClient, ScheduleOptions } from '@temporalio/client';
import { BILLING_TASK_QUEUE, SUBSCRIPTION_LAPSE_SCHEDULE_ID } from './billing.constants';

/** 03:30 UTC (09:00 in India) every day. */
const SUBSCRIPTION_LAPSE_SCHEDULE = {
  spec: { calendars: [{ hour: 3, minute: 30 }] },
  action: {
    type: 'startWorkflow',
    workflowType: 'subscriptionLapseWorkflow',
    taskQueue: BILLING_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '24 hours' },
} satisfies Omit<ScheduleOptions, 'scheduleId'>;

/** Brings the lapse schedule to the spec above, creating it when it does not exist. */
export function ensureSubscriptionLapseSchedule(
  schedules: ScheduleClient,
  logger: Pick<LoggerService, 'log'>,
): Promise<'created' | 'updated' | 'exists'> {
  return ensureSchedule(
    schedules,
    SUBSCRIPTION_LAPSE_SCHEDULE_ID,
    SUBSCRIPTION_LAPSE_SCHEDULE,
    logger,
  );
}
