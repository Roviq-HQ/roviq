import { CancelledFailure } from '@temporalio/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const activities = vi.hoisted(() => ({
  listRetentionInstitutes: vi.fn<() => Promise<string[]>>(),
  eraseRetainedData: vi.fn(),
}));
vi.mock('@temporalio/workflow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@temporalio/workflow')>()),
  proxyActivities: () => activities,
  log: { error: vi.fn() },
}));

const { applyDataRetention } = await import('../data-retention.workflow.ts');

const summary = (enquiries: number) => ({ enquiries, applications: 1, files: 2 });

describe('applyDataRetention', () => {
  beforeEach(() => {
    activities.listRetentionInstitutes.mockReset().mockResolvedValue(['a', 'b', 'c']);
    activities.eraseRetainedData.mockReset().mockResolvedValue(summary(3));
  });

  it('should run every institute on its own and add up the counts', async () => {
    await expect(applyDataRetention()).resolves.toEqual({
      institutes: 3,
      enquiries: 9,
      applications: 3,
      files: 6,
    });
    expect(activities.eraseRetainedData.mock.calls).toEqual([['a'], ['b'], ['c']]);
  });

  it('should go on after an institute that failed, and fail the run at the end', async () => {
    activities.eraseRetainedData.mockImplementation(async (tenantId: string) => {
      if (tenantId === 'a') throw new Error('database unavailable');
      return summary(1);
    });
    await expect(applyDataRetention()).rejects.toThrow('Retention failed for 1 institutes');
    expect(activities.eraseRetainedData.mock.calls).toEqual([['a'], ['b'], ['c']]);
  });

  it('should stop when it is cancelled', async () => {
    activities.eraseRetainedData.mockRejectedValue(new CancelledFailure('cancelled'));
    await expect(applyDataRetention()).rejects.toThrow('cancelled');
    expect(activities.eraseRetainedData).toHaveBeenCalledTimes(1);
  });

  it('should do nothing when no institute has set a period', async () => {
    activities.listRetentionInstitutes.mockResolvedValue([]);
    await expect(applyDataRetention()).resolves.toMatchObject({ institutes: 0, enquiries: 0 });
    expect(activities.eraseRetainedData).not.toHaveBeenCalled();
  });
});
