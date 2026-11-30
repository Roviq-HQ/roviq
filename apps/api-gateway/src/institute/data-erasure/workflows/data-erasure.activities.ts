import type { ErasureRowKey } from '@roviq/common-types';
import { ApplicationFailure } from '@temporalio/common';
import type { DataErasureRun } from '../data-erasure-run';
import type { ErasureRunInfo } from '../erasure.repository';
import { type DataErasureInput, ERASURE_FAILURE } from './data-erasure.types';

/** Activities return ids and keys only: Temporal keeps them in its history. */
export function createDataErasureActivities(run: DataErasureRun) {
  return {
    beginErasure({ tenantId, requestId }: DataErasureInput): Promise<ErasureRunInfo | null> {
      return run.begin(tenantId, requestId);
    },
    async eraseItem(input: DataErasureInput, key: ErasureRowKey): Promise<void> {
      await withoutDetails(`${key} was not erased`, () =>
        run.erase(input.tenantId, input.requestId, key),
      );
    },
    async purgeErasedFiles({ tenantId, requestId }: DataErasureInput): Promise<void> {
      const left = await run.purgeFiles(tenantId, requestId);
      if (left.failed > 0) {
        throw ApplicationFailure.retryable(
          `${left.failed} files were not removed`,
          ERASURE_FAILURE.FILE_NOT_REMOVED,
        );
      }
      if (left.inUse > 0) {
        throw ApplicationFailure.nonRetryable(
          `${left.inUse} files are still in use`,
          ERASURE_FAILURE.FILE_IN_USE,
        );
      }
    },
    async completeErasure({ tenantId, requestId }: DataErasureInput): Promise<void> {
      await withoutDetails('The result was not stored', () => run.complete(tenantId, requestId));
    },
    failErasure({ tenantId, requestId }: DataErasureInput, code: string): Promise<void> {
      return run.fail(tenantId, requestId, code);
    },
  };
}

export type DataErasureActivities = ReturnType<typeof createDataErasureActivities>;

/** A database error names values, and Temporal stores an error's message and cause. */
async function withoutDetails(message: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    const name = err instanceof Error ? err.name : 'Error';
    throw ApplicationFailure.retryable(`${message} (${name})`);
  }
}
