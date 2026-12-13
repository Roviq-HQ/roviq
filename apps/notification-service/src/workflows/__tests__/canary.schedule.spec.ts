import { type CanaryTimetable, canaryTimetableOf } from '@roviq/notifications';
import { createMock } from '@roviq/testing';
import {
  ScheduleAlreadyRunning,
  type ScheduleClient,
  type ScheduleDescription,
  type ScheduleHandle,
  ScheduleNotFoundError,
  ServiceError,
} from '@temporalio/client';
import { describe, expect, it, vi } from 'vitest';
import { CANARY_SCHEDULE_ID, canaryCalendars, syncCanarySchedule } from '../canary.schedule.ts';

const MON_TO_SAT = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const TIMETABLE: CanaryTimetable = {
  windows: [
    { start: 6 * 60 + 30, end: 9 * 60 + 45, everyMinutes: 15 },
    { start: 10 * 60, end: 15 * 60, everyMinutes: 60 },
  ],
  days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
  timeZone: 'Asia/Kolkata',
};
const EMAIL_SMS = { channels: ['EMAIL', 'SMS'] as const, timetable: TIMETABLE };
const EMAIL = { channels: ['EMAIL'] as const, timetable: TIMETABLE };

const WANTED = {
  spec: {
    calendars: [
      { hour: 6, minute: { start: 30, end: 45, step: 15 }, dayOfWeek: MON_TO_SAT },
      {
        hour: { start: 7, end: 9, step: 1 },
        minute: { start: 0, end: 45, step: 15 },
        dayOfWeek: MON_TO_SAT,
      },
      { hour: { start: 10, end: 15, step: 1 }, minute: 0, dayOfWeek: MON_TO_SAT },
    ],
    timezone: 'Asia/Kolkata',
  },
  action: {
    type: 'startWorkflow',
    workflowType: 'DeliveryCanaryWorkflow',
    taskQueue: 'notifications',
    args: [{ channels: ['EMAIL', 'SMS'] }],
  },
  policies: { overlap: 'SKIP', catchupWindow: '1 minute' },
};

const notFound = () => new ScheduleNotFoundError('not found', CANARY_SCHEDULE_ID);

function schedulesWith(handle: {
  update?: ScheduleHandle['update'];
  delete?: ScheduleHandle['delete'];
  create?: ScheduleClient['create'];
}) {
  const update = vi.fn(handle.update ?? (() => Promise.resolve()));
  const remove = vi.fn(handle.delete ?? (() => Promise.resolve()));
  const create = vi.fn(handle.create ?? (() => Promise.reject(new Error('unused'))));
  const getHandle = vi.fn(() => createMock<ScheduleHandle>({ update, delete: remove }));
  return {
    schedules: createMock<ScheduleClient>({ getHandle, create }),
    getHandle,
    update,
    remove,
    create,
  };
}

describe('syncCanarySchedule', () => {
  const logger = { log: vi.fn() };

  it("should replace an existing schedule's interval with the timetable and keep its pause", async () => {
    const previous = createMock<ScheduleDescription>({
      spec: { intervals: [{ every: 900_000, offset: 0 }], calendars: [] },
      state: { paused: true, note: 'provider outage', remainingActions: undefined },
    });
    let sent: unknown;
    const { schedules, getHandle, create, remove } = schedulesWith({
      update: async (fn) => {
        sent = fn(previous);
      },
    });

    await expect(syncCanarySchedule(schedules, EMAIL_SMS, logger)).resolves.toBe('updated');

    expect(getHandle).toHaveBeenCalledWith(CANARY_SCHEDULE_ID);
    expect(sent).toEqual({
      ...WANTED,
      state: { paused: true, note: 'provider outage', remainingActions: undefined },
    });
    expect(create).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('should create the schedule when Temporal does not know it', async () => {
    const { schedules, create } = schedulesWith({
      update: () => Promise.reject(notFound()),
      create: () => Promise.resolve(createMock<ScheduleHandle>()),
    });

    await expect(syncCanarySchedule(schedules, EMAIL_SMS, logger)).resolves.toBe('created');

    expect(create).toHaveBeenCalledWith({ scheduleId: CANARY_SCHEDULE_ID, ...WANTED });
  });

  it('should accept a schedule another instance created in the meantime', async () => {
    const { schedules } = schedulesWith({
      update: () => Promise.reject(notFound()),
      create: () => Promise.reject(new ScheduleAlreadyRunning('exists', CANARY_SCHEDULE_ID)),
    });

    await expect(syncCanarySchedule(schedules, EMAIL, logger)).resolves.toBe('exists');
  });

  it('should not create anything when the update fails for another reason', async () => {
    const failure = new ServiceError('unavailable');
    const { schedules, create } = schedulesWith({ update: () => Promise.reject(failure) });

    await expect(syncCanarySchedule(schedules, EMAIL, logger)).rejects.toBe(failure);
    expect(create).not.toHaveBeenCalled();
  });

  it('should remove the schedule when the canary is off', async () => {
    const { schedules, remove, update } = schedulesWith({});

    await expect(syncCanarySchedule(schedules, null, logger)).resolves.toBe('removed');

    expect(remove).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });

  it('should accept that there is no schedule to remove', async () => {
    const { schedules } = schedulesWith({ delete: () => Promise.reject(notFound()) });

    await expect(syncCanarySchedule(schedules, null, logger)).resolves.toBe('absent');
  });

  it('should throw when removing fails for another reason', async () => {
    const failure = new ServiceError('permission denied');
    const { schedules } = schedulesWith({ delete: () => Promise.reject(failure) });

    await expect(syncCanarySchedule(schedules, null, logger)).rejects.toBe(failure);
  });
});

describe('canaryCalendars', () => {
  it('should give the default timetable as three calendar entries from Monday to Saturday', () => {
    expect(canaryCalendars(canaryTimetableOf({}))).toEqual([
      { hour: 6, minute: { start: 30, end: 45, step: 15 }, dayOfWeek: MON_TO_SAT },
      {
        hour: { start: 7, end: 9, step: 1 },
        minute: { start: 0, end: 45, step: 15 },
        dayOfWeek: MON_TO_SAT,
      },
      { hour: { start: 10, end: 15, step: 1 }, minute: 0, dayOfWeek: MON_TO_SAT },
    ]);
  });

  it('should list minutes that are not evenly spaced one by one', () => {
    expect(
      canaryCalendars(
        canaryTimetableOf({
          NOTIFICATION_CANARY_WINDOWS: '08:00-08:20/20,08:50-08:50/5',
          NOTIFICATION_CANARY_DAYS: 'SUN',
        }),
      ),
    ).toEqual([{ hour: 8, minute: [0, 20, 50], dayOfWeek: ['SUNDAY'] }]);
  });
});
