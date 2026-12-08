import type { LoggerService } from '@nestjs/common';
import {
  ScheduleAlreadyRunning,
  type ScheduleClient,
  ScheduleNotFoundError,
  type ScheduleOptions,
} from '@temporalio/client';
import { STUDENT_ADMISSION_TASK_QUEUE } from './student-admission.types.ts';

export const OFFER_EXPIRY_SCHEDULE_ID = 'admission-offer-expiry';

const OFFER_EXPIRY_SCHEDULE = {
  spec: { intervals: [{ every: '15 minutes' }] },
  action: {
    type: 'startWorkflow',
    workflowType: 'expireAdmissionOffers',
    taskQueue: STUDENT_ADMISSION_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '15 minutes' },
} satisfies Omit<ScheduleOptions, 'scheduleId'>;

/**
 * Brings the offer expiry schedule to the spec above, creating it when it does not exist.
 * Every gateway that runs the worker calls this at start; only a not-found answer leads to a
 * create, any other error is thrown.
 */
export async function ensureOfferExpirySchedule(
  schedules: ScheduleClient,
  logger: Pick<LoggerService, 'log'>,
): Promise<'created' | 'updated' | 'exists'> {
  try {
    await schedules.getHandle(OFFER_EXPIRY_SCHEDULE_ID).update((previous) => ({
      ...OFFER_EXPIRY_SCHEDULE,
      // An operator's pause and its note survive a deploy.
      state: previous.state,
    }));
    logger.log(`Updated Temporal schedule ${OFFER_EXPIRY_SCHEDULE_ID}`);
    return 'updated';
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
  }

  try {
    await schedules.create({ scheduleId: OFFER_EXPIRY_SCHEDULE_ID, ...OFFER_EXPIRY_SCHEDULE });
  } catch (err) {
    // Another gateway created it between our update and create, from the same spec.
    if (err instanceof ScheduleAlreadyRunning) return 'exists';
    throw err;
  }
  logger.log(`Created Temporal schedule ${OFFER_EXPIRY_SCHEDULE_ID}`);
  return 'created';
}
