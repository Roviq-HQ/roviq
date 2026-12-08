import type { ErasureRowKey } from '@roviq/common-types';
import { ApplicationFailure } from '@temporalio/common';
import { type DataErasureRun, ErasureExecutionOffError } from '../data-erasure-run.ts';
import type { ErasureRunInfo } from '../erasure.repository.ts';
import { type DataErasureInput, ERASURE_FAILURE } from './data-erasure.types.ts';

/** Activities return ids and keys only: Temporal keeps them in its history. */
export function createDataErasureActivities(run: DataErasureRun) {
  return {
    beginErasure({ tenantId, requestId }: DataErasureInput): Promise<ErasureRunInfo | null> {
      return withoutDetails('The run did not start', () => run.begin(tenantId, requestId));
    },
    async eraseItem(input: DataErasureInput, key: ErasureRowKey): Promise<void> {
      await withoutDetails(`${key} was not erased`, () =>
        run.erase(input.tenantId, input.requestId, key),
      );
    },
    async purgeErasedFiles({ tenantId, requestId }: DataErasureInput): Promise<void> {
      await withoutDetails('The files were not removed', async () => {
        const { failed } = await run.purgeFiles(tenantId, requestId);
        if (failed > 0) {
          throw ApplicationFailure.retryable(
            `${failed} files were not removed`,
            ERASURE_FAILURE.FILE_NOT_REMOVED,
          );
        }
      });
    },
    async storeErasureResult({ tenantId, requestId }: DataErasureInput): Promise<void> {
      await withoutDetails('The result was not stored', () => run.store(tenantId, requestId));
    },
    async announceErasure({ tenantId, requestId }: DataErasureInput): Promise<void> {
      await withoutDetails('The result was not announced', () => run.announce(tenantId, requestId));
    },
    async failErasure({ tenantId, requestId }: DataErasureInput, code: string): Promise<void> {
      await withoutDetails('The failure was not stored', () => run.fail(tenantId, requestId, code));
    },
  };
}

export type DataErasureActivities = ReturnType<typeof createDataErasureActivities>;

/** A database error names values, and Temporal stores an error's message and cause. */
async function withoutDetails<T>(message: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ErasureExecutionOffError) {
      throw ApplicationFailure.nonRetryable(
        'Execution is off on the server',
        ERASURE_FAILURE.EXECUTION_OFF,
      );
    }
    if (err instanceof ApplicationFailure) throw err;
    const name = err instanceof Error ? err.name : 'Error';
    throw ApplicationFailure.retryable(`${message} (${name})`);
  }
}
