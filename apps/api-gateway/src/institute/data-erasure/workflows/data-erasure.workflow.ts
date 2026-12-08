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
import type { DataErasureActivities } from './data-erasure.activities.ts';
import type { DataErasureInput, ErasureFailure } from './data-erasure.types.ts';

const { beginErasure, eraseItem, purgeErasedFiles, storeErasureResult } =
  proxyActivities<DataErasureActivities>({
    startToCloseTimeout: '10 minutes',
    retry: { maximumAttempts: 5, initialInterval: '2 seconds', backoffCoefficient: 2 },
  });

// No attempt limit: a run is never left IN_PROGRESS, or finished without its audit entry, because
// a store was away for a while.
const { announceErasure, failErasure } = proxyActivities<DataErasureActivities>({
  startToCloseTimeout: '1 minute',
  retry: { initialInterval: '2 seconds', backoffCoefficient: 2, maximumInterval: '5 minutes' },
});

export type DataErasureOutcome = 'COMPLETED' | 'FAILED' | 'NOT_RUN';

export async function eraseStudentData(input: DataErasureInput): Promise<DataErasureOutcome> {
  let failure: ErasureFailure | null;
  try {
    const run = await beginErasure(input);
    if (!run) return 'NOT_RUN';
    failure = await erase(input, run.items);
    if (!failure) failure = await store(input);
  } catch (err) {
    // Cancelled, or the start itself failed: what has begun ends as FAILED and can be run again.
    await CancellationScope.nonCancellable(() => failErasure(input, 'ERASE_FAILED'));
    throw err;
  }
  if (failure) {
    const code = failure;
    await CancellationScope.nonCancellable(() => failErasure(input, code));
    return 'FAILED';
  }
  await CancellationScope.nonCancellable(() => announceErasure(input));
  return 'COMPLETED';
}

async function erase(
  input: DataErasureInput,
  items: Parameters<DataErasureActivities['eraseItem']>[1][],
): Promise<ErasureFailure | null> {
  let failure: ErasureFailure | null = null;
  for (const key of items) {
    try {
      await eraseItem(input, key);
    } catch (err) {
      if (isCancellation(err)) throw err;
      if (failureType(err) === 'EXECUTION_OFF') return 'EXECUTION_OFF';
      // The other rows are erased all the same; a retry of the request does this one again.
      log.error(`${key} was not erased`, { tenantId: input.tenantId });
      failure = 'ERASE_FAILED';
    }
  }
  try {
    await purgeErasedFiles(input);
  } catch (err) {
    if (isCancellation(err)) throw err;
    if (failureType(err) === 'EXECUTION_OFF') return 'EXECUTION_OFF';
    failure ??= 'FILE_NOT_REMOVED';
  }
  return failure;
}

async function store(input: DataErasureInput): Promise<ErasureFailure | null> {
  try {
    await storeErasureResult(input);
    return null;
  } catch (err) {
    if (isCancellation(err)) throw err;
    return 'NOT_COMPLETED';
  }
}

function failureType(err: unknown): string | null {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  return cause instanceof ApplicationFailure ? (cause.type ?? null) : null;
}
