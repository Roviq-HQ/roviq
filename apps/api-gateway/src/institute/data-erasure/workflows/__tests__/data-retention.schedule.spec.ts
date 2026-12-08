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
import { DATA_ERASURE_TASK_QUEUE } from '../data-erasure.types.ts';
import {
  DATA_RETENTION_SCHEDULE_ID,
  ensureDataRetentionSchedule,
} from '../data-retention.schedule.ts';

const CURRENT_SPEC = {
  spec: { calendars: [{ hour: 21, minute: 0 }], timezone: 'UTC' },
  action: {
    type: 'startWorkflow',
    workflowType: 'applyDataRetention',
    taskQueue: DATA_ERASURE_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '12 hours' },
};

const notFound = () => new ScheduleNotFoundError('not found', DATA_RETENTION_SCHEDULE_ID);

function schedulesWith(
  update: ScheduleHandle['update'],
  create = vi.fn<ScheduleClient['create']>(),
) {
  const updateFn = vi.fn(update);
  const getHandle = vi.fn(() => createMock<ScheduleHandle>({ update: updateFn }));
  return {
    schedules: createMock<ScheduleClient>({ getHandle, create }),
    getHandle,
    update: updateFn,
    create,
  };
}

describe('ensureDataRetentionSchedule', () => {
  const logger = { log: vi.fn() };

  it('should create the daily schedule when Temporal does not know it', async () => {
    const { schedules, getHandle, create } = schedulesWith(() => Promise.reject(notFound()));

    await expect(ensureDataRetentionSchedule(schedules, logger)).resolves.toBe('created');

    expect(getHandle).toHaveBeenCalledWith(DATA_RETENTION_SCHEDULE_ID);
    expect(create).toHaveBeenCalledWith({
      scheduleId: DATA_RETENTION_SCHEDULE_ID,
      ...CURRENT_SPEC,
    });
  });

  it('should bring an existing schedule to the current spec and keep its pause', async () => {
    const previous = createMock<ScheduleDescription>({
      state: { paused: true, note: 'paused for maintenance', remainingActions: undefined },
    });
    let sent: unknown;
    const { schedules, create } = schedulesWith(async (updateFn) => {
      sent = updateFn(previous);
    });

    await expect(ensureDataRetentionSchedule(schedules, logger)).resolves.toBe('updated');

    expect(sent).toEqual({
      ...CURRENT_SPEC,
      state: { paused: true, note: 'paused for maintenance', remainingActions: undefined },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('should not create anything when Temporal fails for another reason', async () => {
    const failure = new ServiceError('unavailable');
    const { schedules, create } = schedulesWith(() => Promise.reject(failure));

    await expect(ensureDataRetentionSchedule(schedules, logger)).rejects.toBe(failure);

    expect(create).not.toHaveBeenCalled();
  });

  it('should accept a schedule another gateway created in the meantime', async () => {
    const create = vi
      .fn<ScheduleClient['create']>()
      .mockRejectedValue(new ScheduleAlreadyRunning('exists', DATA_RETENTION_SCHEDULE_ID));
    const { schedules } = schedulesWith(() => Promise.reject(notFound()), create);

    await expect(ensureDataRetentionSchedule(schedules, logger)).resolves.toBe('exists');
  });

  it('should throw when the create fails for another reason', async () => {
    const failure = new ServiceError('permission denied');
    const create = vi.fn<ScheduleClient['create']>().mockRejectedValue(failure);
    const { schedules } = schedulesWith(() => Promise.reject(notFound()), create);

    await expect(ensureDataRetentionSchedule(schedules, logger)).rejects.toBe(failure);
  });
});
