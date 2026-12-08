/**
 * Erases what is past the retention periods of each institute (ROV-172). Task queue:
 * `data-erasure`. Started by the `privacy-retention-daily` schedule, never by a request.
 */
import { ApplicationFailure, isCancellation, log, proxyActivities } from '@temporalio/workflow';
import type { DataRetentionActivities } from './data-retention.activities.ts';

const { listRetentionInstitutes, eraseRetainedData } = proxyActivities<DataRetentionActivities>({
  startToCloseTimeout: '15 minutes',
  retry: { maximumAttempts: 3 },
});

export interface DataRetentionRun {
  institutes: number;
  enquiries: number;
  applications: number;
  files: number;
}

export async function applyDataRetention(): Promise<DataRetentionRun> {
  const tenantIds = await listRetentionInstitutes();
  const run: DataRetentionRun = {
    institutes: tenantIds.length,
    enquiries: 0,
    applications: 0,
    files: 0,
  };
  let failed = 0;
  for (const tenantId of tenantIds) {
    try {
      const summary = await eraseRetainedData(tenantId);
      run.enquiries += summary.enquiries;
      run.applications += summary.applications;
      run.files += summary.files;
    } catch (err) {
      if (isCancellation(err)) throw err;
      failed += 1;
      log.error('Retention failed for an institute', { tenantId });
    }
  }
  // The other institutes are done, and the next day's run tries this one again.
  if (failed > 0) {
    throw ApplicationFailure.nonRetryable(`Retention failed for ${failed} institutes`);
  }
  return run;
}
