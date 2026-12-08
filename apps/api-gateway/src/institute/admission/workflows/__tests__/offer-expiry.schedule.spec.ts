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
import { ensureOfferExpirySchedule, OFFER_EXPIRY_SCHEDULE_ID } from '../offer-expiry.schedule.ts';
import { STUDENT_ADMISSION_TASK_QUEUE } from '../student-admission.types.ts';

const CURRENT_SPEC = {
  spec: { intervals: [{ every: '15 minutes' }] },
  action: {
    type: 'startWorkflow',
    workflowType: 'expireAdmissionOffers',
    taskQueue: STUDENT_ADMISSION_TASK_QUEUE,
  },
  policies: { overlap: 'SKIP', catchupWindow: '15 minutes' },
};

const notFound = () => new ScheduleNotFoundError('not found', OFFER_EXPIRY_SCHEDULE_ID);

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

describe('ensureOfferExpirySchedule', () => {
  const logger = { log: vi.fn() };

  it('should create the 15-minute schedule when Temporal does not know it', async () => {
    const { schedules, getHandle, create } = schedulesWith(() => Promise.reject(notFound()));

    await expect(ensureOfferExpirySchedule(schedules, logger)).resolves.toBe('created');

    expect(getHandle).toHaveBeenCalledWith(OFFER_EXPIRY_SCHEDULE_ID);
    expect(create).toHaveBeenCalledWith({ scheduleId: OFFER_EXPIRY_SCHEDULE_ID, ...CURRENT_SPEC });
  });

  it('should bring an existing schedule to the current spec and keep its pause', async () => {
    const previous = createMock<ScheduleDescription>({
      state: { paused: true, note: 'paused for maintenance', remainingActions: undefined },
    });
    let sent: unknown;
    const { schedules, create } = schedulesWith(async (updateFn) => {
      sent = updateFn(previous);
    });

    await expect(ensureOfferExpirySchedule(schedules, logger)).resolves.toBe('updated');

    expect(sent).toEqual({
      ...CURRENT_SPEC,
      state: { paused: true, note: 'paused for maintenance', remainingActions: undefined },
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('should not create anything when Temporal fails for another reason', async () => {
    const failure = new ServiceError('unavailable');
    const { schedules, create } = schedulesWith(() => Promise.reject(failure));

    await expect(ensureOfferExpirySchedule(schedules, logger)).rejects.toBe(failure);

    expect(create).not.toHaveBeenCalled();
  });

  it('should accept a schedule another gateway created in the meantime', async () => {
    const create = vi
      .fn<ScheduleClient['create']>()
      .mockRejectedValue(new ScheduleAlreadyRunning('exists', OFFER_EXPIRY_SCHEDULE_ID));
    const { schedules } = schedulesWith(() => Promise.reject(notFound()), create);

    await expect(ensureOfferExpirySchedule(schedules, logger)).resolves.toBe('exists');
  });

  it('should throw when the create fails for another reason', async () => {
    const failure = new ServiceError('permission denied');
    const create = vi.fn<ScheduleClient['create']>().mockRejectedValue(failure);
    const { schedules } = schedulesWith(() => Promise.reject(notFound()), create);

    await expect(ensureOfferExpirySchedule(schedules, logger)).rejects.toBe(failure);
  });
});
