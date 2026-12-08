import { Injectable, Logger } from '@nestjs/common';
import {
  assertOwnSession,
  BusinessException,
  type DataRetention,
  dataRetentionSchema,
  ErrorCode,
  type InstituteContext,
} from '@roviq/common-types';
import type { DataRetentionInput } from './dto/data-retention.input.ts';
import { DataRetentionRepository } from './repositories/data-retention.repository.ts';
import type { DataRetentionPreviewRecord, DataRetentionRecord } from './repositories/types.ts';

@Injectable()
export class DataRetentionService {
  private readonly logger = new Logger(DataRetentionService.name);

  constructor(private readonly repo: DataRetentionRepository) {}

  find(ctx: InstituteContext): Promise<DataRetentionRecord> {
    return this.repo.find(ctx);
  }

  async preview(
    ctx: InstituteContext,
    input: DataRetentionInput,
  ): Promise<DataRetentionPreviewRecord> {
    return this.repo.preview(ctx, parse(input));
  }

  /** A setting that erases data is the institute's own decision: not for an impersonator. */
  async update(
    ctx: InstituteContext,
    input: DataRetentionInput,
    current: DataRetentionInput,
  ): Promise<DataRetentionRecord> {
    assertOwnSession(ctx);
    const result = await this.repo.save(ctx, parse(input), parse(current));
    if (result.kind === 'changed') {
      throw new BusinessException(
        ErrorCode.CONCURRENT_MODIFICATION,
        'The retention periods changed in the meantime',
      );
    }
    this.logger.log({ tenantId: ctx.tenantId }, 'Retention periods changed');
    return result.row;
  }
}

/** A period left out is off, like null. */
function parse(input: DataRetentionInput): DataRetention {
  const parsed = dataRetentionSchema.safeParse({
    closedEnquiryMonths: input.closedEnquiryMonths ?? null,
    nonAdmittedApplicationDays: input.nonAdmittedApplicationDays ?? null,
  });
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new BusinessException(
      ErrorCode.DATA_RETENTION_INVALID,
      `Not a valid retention period: ${fields}`,
    );
  }
  return parsed.data;
}
