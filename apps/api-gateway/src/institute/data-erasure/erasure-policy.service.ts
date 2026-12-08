import { Injectable, Logger } from '@nestjs/common';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  assertOwnSession,
  BusinessException,
  ERASURE_ROW_KEYS,
  type ErasureRows,
  ErrorCode,
  erasureRowsSchema,
  type InstituteContext,
} from '@roviq/common-types';
import type { SaveDataErasurePolicyInput } from './dto/save-data-erasure-policy.input.ts';
import type { ErasurePolicyModel } from './models/data-erasure.model.ts';
import { ErasurePolicyRepository } from './repositories/erasure-policy.repository.ts';
import type { ErasurePolicyRecord } from './repositories/types.ts';

function toModel({ policy, savedBy }: ErasurePolicyRecord): ErasurePolicyModel {
  return {
    version: policy.version,
    rows: ERASURE_ROW_KEYS.map((key) => ({ key, ...policy.rows[key] })),
    savedAt: new Date(policy.savedAt),
    savedBy,
  };
}

function parseRows(input: SaveDataErasurePolicyInput): ErasureRows {
  const rows = Object.fromEntries(
    input.rows.map(({ key, enrolled, left }) => [key, { enrolled, left }]),
  );
  const parsed = erasureRowsSchema.safeParse(rows);
  // A repeated row would hide behind the last one.
  if (!parsed.success || input.rows.length !== ERASURE_ROW_KEYS.length) {
    throw new BusinessException(
      ErrorCode.ERASURE_POLICY_INVALID,
      'Every row exactly once; what goes while enrolled also goes after leaving',
    );
  }
  return parsed.data;
}

@Injectable()
export class ErasurePolicyService {
  private readonly logger = new Logger(ErasurePolicyService.name);

  constructor(private readonly repo: ErasurePolicyRepository) {}

  async get(access: InstituteReadAccess): Promise<ErasurePolicyModel | null> {
    const record = await this.repo.find(access);
    return record && toModel(record);
  }

  /** What an institute erases is its own decision: not for an impersonator. */
  async save(
    ctx: InstituteContext,
    input: SaveDataErasurePolicyInput,
  ): Promise<ErasurePolicyModel> {
    assertOwnSession(ctx);
    const result = await this.repo.save(ctx, parseRows(input), input.expectedVersion);
    if (result.kind === 'changed') {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The erasure setup changed in the meantime',
      );
    }
    this.logger.log({ tenantId: ctx.tenantId }, 'Erasure setup saved');
    return toModel(result.record);
  }
}
