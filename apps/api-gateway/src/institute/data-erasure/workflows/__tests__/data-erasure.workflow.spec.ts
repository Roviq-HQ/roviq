import {
  ActivityFailure,
  ApplicationFailure,
  CancelledFailure,
  RetryState,
} from '@temporalio/common';
import type { ActivityOptions } from '@temporalio/workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const activities = vi.hoisted(() => ({
  beginErasure: vi.fn(),
  eraseItem: vi.fn(),
  purgeErasedFiles: vi.fn(),
  storeErasureResult: vi.fn(),
  announceErasure: vi.fn(),
  failErasure: vi.fn(),
}));
// A plain list, not a mock: the workflow module asks for its activities once, when it loads,
// and Vitest clears every mock's calls before each test.
const proxyOptions = vi.hoisted((): ActivityOptions[] => []);
vi.mock('@temporalio/workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@temporalio/workflow')>()),
  proxyActivities: (options: ActivityOptions) => {
    proxyOptions.push(options);
    return activities;
  },
  log: { error: vi.fn() },
  CancellationScope: { nonCancellable: (work: () => Promise<unknown>) => work() },
}));

const { eraseStudentData } = await import('../data-erasure.workflow.ts');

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
      activities.storeErasureResult.mock.invocationCallOrder[0],
    ];
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(activities.failErasure).not.toHaveBeenCalled();
  });

  it('should do nothing when the request may not run', async () => {
    activities.beginErasure.mockResolvedValue(null);
    await expect(eraseStudentData(INPUT)).resolves.toBe('NOT_RUN');
    expect(activities.eraseItem).not.toHaveBeenCalled();
    expect(activities.purgeErasedFiles).not.toHaveBeenCalled();
    expect(activities.storeErasureResult).not.toHaveBeenCalled();
  });

  it('should go on after an item that failed, and fail the request at the end', async () => {
    activities.eraseItem.mockRejectedValueOnce(new Error('no'));
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.eraseItem).toHaveBeenCalledTimes(2);
    expect(activities.purgeErasedFiles).toHaveBeenCalledTimes(1);
    expect(activities.storeErasureResult).not.toHaveBeenCalled();
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'ERASE_FAILED');
  });

  it('should fail the request when a file was left', async () => {
    activities.purgeErasedFiles.mockRejectedValue(new Error('no'));
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'FILE_NOT_REMOVED');
  });

  /** As Temporal hands an activity's failure to the workflow. */
  const off = () =>
    new ActivityFailure(
      'failed',
      'eraseItem',
      'a',
      RetryState.NON_RETRYABLE_FAILURE,
      'worker',
      ApplicationFailure.nonRetryable('off', 'EXECUTION_OFF'),
    );

  it('should erase nothing more and remove no file once execution is off', async () => {
    activities.eraseItem.mockRejectedValueOnce(off());
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.eraseItem).toHaveBeenCalledTimes(1);
    expect(activities.purgeErasedFiles).not.toHaveBeenCalled();
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'EXECUTION_OFF');
  });

  it('should say so when execution is off before the files, also after an item that failed', async () => {
    activities.eraseItem.mockRejectedValueOnce(new Error('no'));
    activities.purgeErasedFiles.mockRejectedValue(off());
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.storeErasureResult).not.toHaveBeenCalled();
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'EXECUTION_OFF');
  });

  it('should end as failed when the start itself failed', async () => {
    activities.beginErasure.mockRejectedValue(new Error('no'));
    await expect(eraseStudentData(INPUT)).rejects.toThrow('no');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'ERASE_FAILED');
  });

  it('should announce after storing, and never take a stored result back', async () => {
    activities.announceErasure.mockRejectedValue(new Error('no'));
    await expect(eraseStudentData(INPUT)).rejects.toThrow('no');
    expect(activities.storeErasureResult).toHaveBeenCalledTimes(1);
    expect(activities.failErasure).not.toHaveBeenCalled();
  });

  it('should bound the attempts of the run, and not those that end it', () => {
    const [run, end] = proxyOptions;
    expect(run?.retry?.maximumAttempts).toBe(5);
    expect(end?.retry).toBeDefined();
    expect(end?.retry?.maximumAttempts).toBeUndefined();
    expect(end?.retry).toMatchObject({ backoffCoefficient: 2, maximumInterval: '5 minutes' });
  });

  it('should fail the request when its result could not be stored', async () => {
    activities.storeErasureResult.mockRejectedValue(new Error('no'));
    await expect(eraseStudentData(INPUT)).resolves.toBe('FAILED');
    expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'NOT_COMPLETED');
  });

  it.each(['eraseItem', 'purgeErasedFiles', 'storeErasureResult'] as const)(
    'should end as failed, so it can be run again, when it is cancelled in %s',
    async (step) => {
      activities[step].mockRejectedValue(new CancelledFailure('cancelled'));
      await expect(eraseStudentData(INPUT)).rejects.toThrow('cancelled');
      expect(activities.failErasure).toHaveBeenCalledExactlyOnceWith(INPUT, 'ERASE_FAILED');
    },
  );
});
