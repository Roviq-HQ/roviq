import { Injectable, Logger } from '@nestjs/common';
import {
  assertOwnSession,
  BusinessException,
  ErrorCode,
  GRIEVANCE_DESCRIPTION_MAX_LENGTH,
  GRIEVANCE_DESCRIPTION_MIN_LENGTH,
  GRIEVANCE_OPEN_LIMIT,
  GRIEVANCE_RESPONSE_MAX_LENGTH,
  GRIEVANCE_STATE_MACHINE,
  GRIEVANCE_STATUS_VALUES,
  GrievanceStatus,
  grievanceTextProblem,
  type InstituteContext,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { decodeIdCursor, encodeCursor } from '../../common/pagination/relay-pagination.model.ts';
import type { GrievanceFilterInput } from './dto/grievance-filter.input.ts';
import type { RaiseGrievanceInput } from './dto/raise-grievance.input.ts';
import { GrievanceRepository } from './repositories/grievance.repository.ts';
import type {
  GrievanceRecord,
  GrievanceTransitionResult,
  OwnGrievanceRecord,
} from './repositories/types.ts';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/** The statuses an answer may be given in. */
const ANSWERABLE = GRIEVANCE_STATUS_VALUES.filter((status) =>
  GRIEVANCE_STATE_MACHINE.canTransition(status, GrievanceStatus.RESOLVED),
);

export interface GrievanceConnectionResult {
  edges: { node: GrievanceRecord; cursor: string }[];
  pageInfo: {
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor: string | null;
    endCursor: string | null;
  };
  totalCount: number;
}

@Injectable()
export class GrievanceService {
  private readonly logger = new Logger(GrievanceService.name);

  constructor(private readonly repo: GrievanceRepository) {}

  // A grievance may be about the person who would act as someone else, so no operation here is
  // open to an impersonation session.

  async raise(ctx: InstituteContext, input: RaiseGrievanceInput): Promise<OwnGrievanceRecord> {
    assertOwnSession(ctx);
    const result = await this.repo.raise(ctx, {
      category: input.category,
      description: this.text(input.grievanceText, 'grievanceText', {
        min: GRIEVANCE_DESCRIPTION_MIN_LENGTH,
        max: GRIEVANCE_DESCRIPTION_MAX_LENGTH,
      }),
      studentProfileId: input.studentProfileId ?? null,
    });
    if (result.kind === 'student_not_found') {
      throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
    }
    if (result.kind === 'limit_reached') {
      throw new BusinessException(
        ErrorCode.GRIEVANCE_LIMIT_REACHED,
        `A member may have ${GRIEVANCE_OPEN_LIMIT} unanswered grievances`,
      );
    }
    this.logger.log(`Grievance ${result.record.id} raised`);
    return result.record;
  }

  async listOwn(ctx: InstituteContext): Promise<OwnGrievanceRecord[]> {
    assertOwnSession(ctx);
    return this.repo.listOwn(ctx);
  }

  async list(
    ctx: InstituteContext,
    filter: GrievanceFilterInput,
    first: number | null,
    after: string | null,
  ): Promise<GrievanceConnectionResult> {
    assertOwnSession(ctx);
    const page = await this.repo.list(ctx, {
      status: filter.status ?? null,
      overdue: filter.overdue ?? false,
      first: Math.min(Math.max(first ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE),
      afterId: after ? decodeIdCursor(after) : null,
    });
    const edges = page.records.map((node) => ({ node, cursor: encodeCursor({ id: node.id }) }));
    return {
      edges,
      pageInfo: {
        hasNextPage: page.hasNextPage,
        hasPreviousPage: Boolean(after),
        startCursor: edges[0]?.cursor ?? null,
        endCursor: edges[edges.length - 1]?.cursor ?? null,
      },
      totalCount: page.totalCount,
    };
  }

  async get(ctx: InstituteContext, id: string): Promise<GrievanceRecord> {
    assertOwnSession(ctx);
    const record = await this.repo.findById(ctx, id);
    if (!record) throw new BusinessException(ErrorCode.GRIEVANCE_NOT_FOUND, 'Grievance not found');
    return record;
  }

  async start(ctx: InstituteContext, id: string): Promise<GrievanceRecord> {
    const current = await this.get(ctx, id);
    GRIEVANCE_STATE_MACHINE.assertTransition(current.status, GrievanceStatus.IN_PROGRESS);
    return this.moved(await this.repo.start(ctx, id), id);
  }

  async resolve(ctx: InstituteContext, id: string, response: string): Promise<GrievanceRecord> {
    const current = await this.get(ctx, id);
    GRIEVANCE_STATE_MACHINE.assertTransition(current.status, GrievanceStatus.RESOLVED);
    const text = this.text(response, 'grievanceAnswerText', {
      min: 1,
      max: GRIEVANCE_RESPONSE_MAX_LENGTH,
    });
    return this.moved(await this.repo.resolve(ctx, id, text, ANSWERABLE), id);
  }

  private moved(result: GrievanceTransitionResult, id: string): GrievanceRecord {
    if (result.kind === 'lost') {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        `Grievance ${id} was changed meanwhile`,
      );
    }
    this.logger.log(`Grievance ${id} is ${result.record.status}`);
    return result.record;
  }

  private text(value: string, field: string, bounds: { min: number; max: number }): string {
    const text = normalizeGrievanceText(value);
    const problem = grievanceTextProblem(text, bounds);
    if (problem) throw new BusinessException(ErrorCode.GRIEVANCE_INVALID, `${field}: ${problem}`);
    return text;
  }
}
