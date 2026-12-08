import type { InstituteReadAccess } from '@roviq/casl';
import type { ErasureRows, InstituteContext } from '@roviq/common-types';
import type { ErasurePolicyRecord, ErasurePolicySaveResult } from './types.ts';

export abstract class ErasurePolicyRepository {
  /** Null: not set up. */
  abstract find(access: InstituteReadAccess): Promise<ErasurePolicyRecord | null>;
  abstract isSet(ctx: InstituteContext): Promise<boolean>;
  /** Saves nothing (`changed`) when the stored version is not `expectedVersion` (0: not set up). */
  abstract save(
    ctx: InstituteContext,
    rows: ErasureRows,
    expectedVersion: number,
  ): Promise<ErasurePolicySaveResult>;
}
