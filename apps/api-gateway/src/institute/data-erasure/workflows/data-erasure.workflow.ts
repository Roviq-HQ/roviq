/**
 * Erases what an approved request fixed (ROV-271). Task queue: `data-erasure`. Started by the
 * approval or a retry. What is erased is read from the request, never from the input.
 */
import {
  ActivityFailure,
  ApplicationFailure,
  CancellationScope,
  isCancellation,
  log,
  proxyActivities,
} from '@temporalio/workflow';
import type { DataErasureActivities } from './data-erasure.activities';
import type { DataErasureInput } from './data-erasure.types';

const { beginErasure, eraseItem, purgeErasedFiles, completeErasure, failErasure } =
  proxyActivities<DataErasureActivities>({
    startToCloseTimeout: '10 minutes',
    retry: { maximumAttempts: 5, initialInterval: '2 seconds', backoffCoefficient: 2 },
  });

export type DataErasureOutcome = 'COMPLETED' | 'FAILED' | 'NOT_RUN';

export async function eraseStudentData(input: DataErasureInput): Promise<DataErasureOutcome> {
  const run = await beginErasure(input);
  if (!run) return 'NOT_RUN';

  let failure: string | null = null;
  for (const key of run.items) {
    try {
      await eraseItem(input, key);
    } catch (err) {
      if (isCancellation(err)) return stopped(input, err);
      // The other rows are erased all the same; a retry of the request does this one again.
      log.error(`${key} was not erased`, { tenantId: input.tenantId });
      failure = 'ERASE_FAILED';
    }
  }
  try {
    await purgeErasedFiles(input);
  } catch (err) {
    if (isCancellation(err)) return stopped(input, err);
    failure ??= failureType(err) ?? 'FILE_NOT_REMOVED';
  }
  if (!failure) {
    try {
      await completeErasure(input);
      return 'COMPLETED';
    } catch (err) {
      if (isCancellation(err)) return stopped(input, err);
      failure = 'NOT_COMPLETED';
    }
  }
  await failErasure(input, failure);
  return 'FAILED';
}

/** A cancelled run ends as FAILED, so the request can be run again. */
async function stopped(input: DataErasureInput, err: unknown): Promise<never> {
  await CancellationScope.nonCancellable(() => failErasure(input, 'ERASE_FAILED'));
  throw err;
}

function failureType(err: unknown): string | null {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  return cause instanceof ApplicationFailure ? (cause.type ?? null) : null;
}
