import type { LoggerService } from '@nestjs/common';
import { type CanaryTimetable, canaryHourGroups } from '@roviq/notifications';
import {
  type CalendarSpec,
  ScheduleAlreadyRunning,
  type ScheduleClient,
  ScheduleNotFoundError,
  type ScheduleOptions,
} from '@temporalio/client';
import type { CanarySettings } from '../config/canary-settings.ts';
import {
  CANARY_WORKFLOW_TYPE,
  type CanaryWorkflowInput,
  NOTIFICATION_TASK_QUEUE,
} from './notification-workflow.types.ts';

export const CANARY_SCHEDULE_ID = 'notification-delivery-canary';

/** Consecutive or evenly spaced values as one range, any other list as single values. */
function asRange(values: readonly number[]): CalendarSpec['minute'] {
  const [first, second] = values;
  if (first === undefined) throw new Error('A calendar entry needs at least one value');
  if (second === undefined) return first;
  const step = second - first;
  const even = values.every((value, i) => value === first + i * step);
  return even ? { start: first, end: first + step * (values.length - 1), step } : [...values];
}

/** The Temporal calendar entries of the timetable, in its own time zone. */
export function canaryCalendars(timetable: CanaryTimetable): CalendarSpec[] {
  return canaryHourGroups(timetable.windows).map((group) => ({
    hour: asRange(group.hours),
    minute: asRange(group.minutes),
    dayOfWeek: [...timetable.days],
  }));
}

/**
 * At the times of the timetable, in its time zone; a run still going when the next is due is
 * skipped, never stacked.
 */
export function canarySchedule(
  settings: Pick<CanarySettings, 'channels' | 'timetable'>,
): Omit<ScheduleOptions, 'scheduleId'> {
  const input: CanaryWorkflowInput = { channels: [...settings.channels] };
  return {
    spec: {
      calendars: canaryCalendars(settings.timetable),
      timezone: settings.timetable.timeZone,
    },
    action: {
      type: 'startWorkflow',
      workflowType: CANARY_WORKFLOW_TYPE,
      taskQueue: NOTIFICATION_TASK_QUEUE,
      args: [input],
    },
    policies: { overlap: 'SKIP', catchupWindow: '1 minute' },
  };
}

export type CanaryScheduleResult = 'created' | 'updated' | 'exists' | 'removed' | 'absent';

/**
 * Brings Temporal to the configured canary: the schedule with these channels and timetable when
 * the canary is on, no schedule when it is off. An update replaces the whole spec, so an older
 * spec's entries do not survive. Only a not-found answer leads to a create; any other error is
 * thrown.
 */
export async function syncCanarySchedule(
  schedules: ScheduleClient,
  settings: Pick<CanarySettings, 'channels' | 'timetable'> | null,
  logger: Pick<LoggerService, 'log'>,
): Promise<CanaryScheduleResult> {
  const handle = schedules.getHandle(CANARY_SCHEDULE_ID);
  if (settings === null || settings.channels.length === 0) {
    try {
      await handle.delete();
    } catch (err) {
      if (err instanceof ScheduleNotFoundError) return 'absent';
      throw err;
    }
    logger.log(`Removed Temporal schedule ${CANARY_SCHEDULE_ID}: the canary is off`);
    return 'removed';
  }

  const wanted = canarySchedule(settings);
  const channels = settings.channels;
  try {
    await handle.update((previous) => ({ ...wanted, state: previous.state }));
    logger.log(`Updated Temporal schedule ${CANARY_SCHEDULE_ID} (${channels.join(', ')})`);
    return 'updated';
  } catch (err) {
    if (!(err instanceof ScheduleNotFoundError)) throw err;
  }

  try {
    await schedules.create({ scheduleId: CANARY_SCHEDULE_ID, ...wanted });
  } catch (err) {
    // Another instance created it between our update and create, from the same settings.
    if (err instanceof ScheduleAlreadyRunning) return 'exists';
    throw err;
  }
  logger.log(`Created Temporal schedule ${CANARY_SCHEDULE_ID} (${channels.join(', ')})`);
  return 'created';
}
