import type { LoggerService } from '@nestjs/common';
import {
  ScheduleAlreadyRunning,
  type ScheduleClient,
  ScheduleNotFoundError,
  type ScheduleOptions,
} from '@temporalio/client';
import { DATA_ERASURE_TASK_QUEUE } from './data-erasure.types.ts';

export const DATA_RETENTION_SCHEDULE_ID = 'privacy-retention-daily';

const DATA_RETENTION_SCHEDULE = {
  // 02:30 in India; the work is bounded, so one hour fits every zone.
  spec: { calendars: [{ hour: 21, minute: 0 }], timezone: 'UTC' },
  action: {
    type: 'startWorkflow',
    workflowType: 'applyDataRetention',
    taskQueue: DATA_ERASURE_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '12 hours' },
} satisfies Omit<ScheduleOptions, 'scheduleId'>;

/**
 * Brings the retention schedule to the spec above, creating it when it does not exist.
 * Every gateway that runs the worker calls this at start; only a not-found answer leads to a
 * create, any other error is thrown.
 */
export async function ensureDataRetentionSchedule(
  schedules: ScheduleClient,
  logger: Pick<LoggerService, 'log'>,
): Promise<'created' | 'updated' | 'exists'> {
  try {
    await schedules.getHandle(DATA_RETENTION_SCHEDULE_ID).update((previous) => ({
      ...DATA_RETENTION_SCHEDULE,
      // An operator's pause and its note survive a deploy.
      state: previous.state,
    }));
    logger.log(`Updated Temporal schedule ${DATA_RETENTION_SCHEDULE_ID}`);
    return 'updated';
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
  }

  try {
    await schedules.create({ scheduleId: DATA_RETENTION_SCHEDULE_ID, ...DATA_RETENTION_SCHEDULE });
  } catch (err) {
    // Another gateway created it between our update and create, from the same spec.
    if (err instanceof ScheduleAlreadyRunning) return 'exists';
    throw err;
  }
  logger.log(`Created Temporal schedule ${DATA_RETENTION_SCHEDULE_ID}`);
  return 'created';
}
