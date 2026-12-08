import type { DataRetention, InstituteContext } from '@roviq/common-types';
import type {
  DataRetentionPreviewRecord,
  DataRetentionRecord,
  DataRetentionSaveResult,
} from './types.ts';

export abstract class DataRetentionRepository {
  abstract find(ctx: InstituteContext): Promise<DataRetentionRecord>;
  /** What the job would erase now under these periods, by the rules the job itself uses. */
  abstract preview(
    ctx: InstituteContext,
    retention: DataRetention,
  ): Promise<DataRetentionPreviewRecord>;
  /**
   * Saves nothing (`changed`) when the stored periods are not `expected`. Waits for a batch of
   * the job that is running; no later batch uses the old periods.
   */
  abstract save(
    ctx: InstituteContext,
    retention: DataRetention,
    expected: DataRetention,
  ): Promise<DataRetentionSaveResult>;
}
