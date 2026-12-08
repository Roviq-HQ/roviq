import type { RetentionErasure, RetentionSummary } from '../retention-erasure.ts';

export function createDataRetentionActivities(erasure: RetentionErasure) {
  return {
    listRetentionInstitutes(): Promise<string[]> {
      return erasure.tenants();
    },
    eraseRetainedData(tenantId: string): Promise<RetentionSummary> {
      return erasure.eraseInstitute(tenantId, new Date());
    },
  };
}

export type DataRetentionActivities = ReturnType<typeof createDataRetentionActivities>;
