import { Injectable, Logger } from '@nestjs/common';
import {
  BusinessException,
  type DataRetention,
  dataRetentionSchema,
  ErrorCode,
  type InstituteContext,
} from '@roviq/common-types';
import type { DataRetentionInput } from './dto/data-retention.input';
import { DataRetentionRepository } from './repositories/data-retention.repository';
import type { DataRetentionPreviewRecord, DataRetentionRecord } from './repositories/types';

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

  async update(ctx: InstituteContext, input: DataRetentionInput): Promise<DataRetentionRecord> {
    const saved = await this.repo.save(ctx, parse(input));
    this.logger.log({ tenantId: ctx.tenantId }, 'Retention periods changed');
    return saved;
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
