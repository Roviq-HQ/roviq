import { ApplicationFailure, CancelledFailure } from '@temporalio/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const activities = vi.hoisted(() => ({
  beginErasure: vi.fn(),
  eraseItem: vi.fn(),
  purgeErasedFiles: vi.fn(),
  completeErasure: vi.fn(),
  failErasure: vi.fn(),
}));
vi.mock('@temporalio/workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@temporalio/workflow')>()),
  proxyActivities: () => activities,
  log: { error: vi.fn() },
  CancellationScope: { nonCancellable: (work: () => Promise<unknown>) => work() },
}));

const { eraseStudentData } = await import('../data-erasure.workflow');

const INPUT = { tenantId: 't', requestId: 'r' };

describe('eraseStudentData', () => {
  beforeEach(() => {
    for (const activity of Object.values(activities))
      activity.mockReset().mockResolvedValue(undefined);
    activities.beginErasure.mockResolvedValue({
      studentProfileId: 's',
      items: ['PHOTO', 'ADDRESSES'],
    });
  });

  it('should erase each fixed item, then the files, then complete', async () => {
    await expect(eraseStudentData(INPUT)).resolves.toBe('COMPLETED');
    expect(activities.eraseItem.mock.calls).toEqual([
      [INPUT, 'PHOTO'],
      [INPUT, 'ADDRESSES'],
    ]);
    const order = [
      activities.eraseItem.mock.invocationCallOrder[1],
      activities.purgeErasedFiles.mock.invocationCallOrder[0],
      activities.completeErasure.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(activities.failErasure).not.toHaveBeenCalled();
  });

  it('should do nothing when the request may not run', async () => {
    activities.beginErasure.mockResolvedValue(null);
    await expect(eraseStudentData(INPUT)).resolves.toBe('NOT_RUN');
    expect(activities.eraseItem).not.toHaveBeenCalled();
    expect(activities.purgeErasedFiles).not.toHaveBeenCalled();
    expect(activities.completeErasure).not.toHaveBeenCalled();
  });

  it('should go on after an item that failed, and fail the request at the end', async () => {
    activities.eraseItem.mockRejectedValueOnce(new Error('no'));
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.eraseItem).toHaveBeenCalledTimes(2);
    expect(activities.purgeErasedFiles).toHaveBeenCalledTimes(1);
    expect(activities.completeErasure).not.toHaveBeenCalled();
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'ERASE_FAILED');
  });

  it('should keep the reason a file was left', async () => {
    activities.purgeErasedFiles.mockRejectedValue(
      ApplicationFailure.nonRetryable('1 files are still in use', 'FILE_IN_USE'),
    );
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'FILE_IN_USE');
  });

  it('should fail the request when its result could not be stored', async () => {
    activities.completeErasure.mockRejectedValue(new Error('no'));
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'NOT_COMPLETED');
  });

  it.each([
    'eraseItem',
    'purgeErasedFiles',
    'completeErasure',
  ] as const)('should end as failed, so it can be run again, when it is cancelled in %s', async (step) => {
    activities[step].mockRejectedValue(new CancelledFailure('cancelled'));
    await expect(eraseStudentData(INPUT)).rejects.toThrow('cancelled');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'ERASE_FAILED');
  });
});
