import type { LoggerService } from '@nestjs/common';
import {
  ScheduleAlreadyRunning,
  type ScheduleClient,
  ScheduleNotFoundError,
  type ScheduleOptions,
} from '@temporalio/client';

/**
 * Brings the schedule `scheduleId` to `spec`, creating it when it does not exist. Only a
 * not-found answer leads to a create; any other error is thrown. An operator's pause and its
 * note survive.
 */
export async function ensureSchedule(
  schedules: ScheduleClient,
  scheduleId: string,
  spec: Omit<ScheduleOptions, 'scheduleId'>,
  logger: Pick<LoggerService, 'log'>,
): Promise<'created' | 'updated' | 'exists'> {
  try {
    await schedules.getHandle(scheduleId).update((previous) => ({
      ...spec,
      state: previous.state,
    }));
    logger.log(`Updated Temporal schedule ${scheduleId}`);
    return 'updated';
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
  }

  try {
    await schedules.create({ scheduleId, ...spec });
  } catch (err) {
    // Another gateway created it between our update and create, from the same spec.
    if (err instanceof ScheduleAlreadyRunning) return 'exists';
    throw err;
  }
  logger.log(`Created Temporal schedule ${scheduleId}`);
  return 'created';
}
