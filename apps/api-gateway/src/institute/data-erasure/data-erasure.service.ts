import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { InstituteReadAccess } from '@roviq/casl';
import {
  assertOwnSession,
  BusinessException,
  DATA_ERASURE_STATE_MACHINE,
  DataErasureStatus,
  ERASURE_NOTE_MAX_LENGTH,
  ERASURE_REJECTION_REASON_LENGTH,
  ErasureRunStart,
  ErrorCode,
  grievanceTextProblem,
  type InstituteContext,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { TemporalClientService, tenantWorkflowId } from '@roviq/temporal';
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/client';
import { decodeIdCursor, encodeCursor } from '../../common/pagination/relay-pagination.model.ts';
import { erasureExecutionEnabled } from './data-erasure-switch.ts';
import type { DataErasureFilterInput } from './dto/data-erasure-filter.input.ts';
import type { RequestDataErasureInput } from './dto/request-data-erasure.input.ts';
import { ErasurePolicyRepository } from './repositories/erasure-policy.repository.ts';
import { ErasureRequestRepository } from './repositories/erasure-request.repository.ts';
import type {
  ErasureApprovalExpectation,
  ErasureDecisionResult,
  ErasurePreviewRecord,
  ErasureRequestRecord,
} from './repositories/types.ts';
import {
  DATA_ERASURE_TASK_QUEUE,
  DATA_ERASURE_WORKFLOW_KIND,
} from './workflows/data-erasure.types.ts';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export interface ErasureRequestConnectionResult {
  edges: { node: ErasureRequestRecord; cursor: string }[];
  pageInfo: {
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor: string | null;
    endCursor: string | null;
  };
  totalCount: number;
}

export interface ErasureRunResult {
  request: ErasureRequestRecord;
  run: ErasureRunStart;
}

@Injectable()
export class DataErasureService {
  private readonly logger = new Logger(DataErasureService.name);

  constructor(
    private readonly requests: ErasureRequestRepository,
    private readonly policies: ErasurePolicyRepository,
    private readonly temporal: TemporalClientService,
    private readonly config: ConfigService,
  ) {}

  async availability(
    ctx: InstituteContext,
  ): Promise<{ executionEnabled: boolean; policySet: boolean }> {
    return {
      executionEnabled: erasureExecutionEnabled(this.config),
      policySet: await this.policies.isSet(ctx),
    };
  }

  async preview(
    access: InstituteReadAccess,
    studentProfileId: string,
  ): Promise<ErasurePreviewRecord> {
    const preview = await this.requests.preview(access, studentProfileId);
    if (!preview) throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
    return preview;
  }

  async list(
    access: InstituteReadAccess,
    filter: DataErasureFilterInput,
    first: number | null,
    after: string | null,
  ): Promise<ErasureRequestConnectionResult> {
    const page = await this.requests.list(access, {
      status: filter.status ?? null,
      overdue: filter.overdue ?? false,
      studentProfileId: filter.studentProfileId ?? null,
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

  async get(access: InstituteReadAccess, id: string): Promise<ErasureRequestRecord> {
    const record = await this.requests.findById(access, id);
    if (!record) throw notFound();
    return record;
  }

  // Asking, taking back and deciding belong to the person, so none is open to an impersonator.

  async request(
    access: InstituteReadAccess,
    input: RequestDataErasureInput,
  ): Promise<ErasureRequestRecord> {
    assertOwnSession(access.user);
    const note = normalizeGrievanceText(input.erasureRequestNote ?? '');
    const result = await this.requests.create(access, {
      studentProfileId: input.studentProfileId,
      note: note ? this.text(note, 'note', { min: 1, max: ERASURE_NOTE_MAX_LENGTH }) : null,
      guardianProfileId: input.guardianProfileId ?? null,
    });
    switch (result.kind) {
      case 'student_not_found':
        throw new BusinessException(ErrorCode.STUDENT_NOT_FOUND, 'Student not found');
      case 'guardian_not_found':
        throw new BusinessException(ErrorCode.GUARDIAN_NOT_FOUND, 'Guardian not found');
      case 'guardian_not_allowed':
        throw new BusinessException(ErrorCode.FORBIDDEN, 'A guardian asks for themself');
      case 'already_open':
        throw new BusinessException(
          ErrorCode.ERASURE_REQUEST_ALREADY_OPEN,
          'The student has an open erasure request',
        );
      case 'ok':
        this.logger.log(`Erasure request ${result.record.id} recorded`);
        return result.record;
    }
  }

  async withdraw(access: InstituteReadAccess, id: string): Promise<ErasureRequestRecord> {
    assertOwnSession(access.user);
    return this.decided(await this.requests.withdraw(access, id), DataErasureStatus.WITHDRAWN);
  }

  async reject(
    access: InstituteReadAccess,
    id: string,
    reason: string,
  ): Promise<ErasureRequestRecord> {
    assertOwnSession(access.user);
    await this.get(access, id);
    const text = this.text(
      normalizeGrievanceText(reason),
      'reason',
      ERASURE_REJECTION_REASON_LENGTH,
    );
    return this.decided(await this.requests.reject(access, id, text), DataErasureStatus.REJECTED);
  }

  async approve(
    access: InstituteReadAccess,
    id: string,
    expected: ErasureApprovalExpectation,
  ): Promise<ErasureRunResult> {
    assertOwnSession(access.user);
    this.assertAvailable();
    const result = await this.requests.approve(access, id, expected);
    switch (result.kind) {
      case 'own_request':
        throw new BusinessException(
          ErrorCode.ERASURE_OWN_REQUEST,
          'Somebody who did not ask, and neither is the student nor is or was their guardian, approves it',
        );
      case 'policy_not_set':
        throw new BusinessException(
          ErrorCode.ERASURE_POLICY_NOT_SET,
          'The institute has not set up what an erasure erases',
        );
      case 'changed':
        throw new BusinessException(
          ErrorCode.CONCURRENT_MODIFICATION,
          'What the request would erase changed in the meantime',
        );
      case 'nothing_to_erase':
        throw new BusinessException(
          ErrorCode.ERASURE_NOTHING_TO_ERASE,
          'The setup erases nothing for this student now',
        );
    }
    const request = this.decided(result, DataErasureStatus.APPROVED);
    try {
      return { request, run: await this.start(access.user.tenantId, id) };
    } catch (err) {
      // Approved is approved: a retry starts the run.
      this.logger.error({ err }, `Erasure ${id} was approved but its run did not start`);
      return { request, run: ErasureRunStart.NOT_STARTED };
    }
  }

  /**
   * Starts the run of a request that failed, whose run did not start, or whose run ended without
   * a result. A run that is going is left alone.
   */
  async retry(access: InstituteReadAccess, id: string): Promise<ErasureRunResult> {
    assertOwnSession(access.user);
    this.assertAvailable();
    const request = await this.get(access, id);
    if (request.status !== DataErasureStatus.IN_PROGRESS) {
      DATA_ERASURE_STATE_MACHINE.assertTransition(request.status, DataErasureStatus.IN_PROGRESS);
    }
    return { request, run: await this.start(access.user.tenantId, id) };
  }

  /** The id carries the institute and the request, so a request has one run at a time. */
  private async start(tenantId: string, requestId: string): Promise<ErasureRunStart> {
    try {
      await this.temporal.startWorkflow('eraseStudentData', {
        taskQueue: DATA_ERASURE_TASK_QUEUE,
        workflowId: tenantWorkflowId(DATA_ERASURE_WORKFLOW_KIND, tenantId, requestId),
        args: [{ tenantId, requestId }],
      });
    } catch (err) {
      if (err instanceof WorkflowExecutionAlreadyStartedError)
        return ErasureRunStart.ALREADY_RUNNING;
      throw err;
    }
    this.logger.log(`Erasure ${requestId} run started`);
    return ErasureRunStart.STARTED;
  }

  private assertAvailable(): void {
    if (!erasureExecutionEnabled(this.config)) {
      throw new BusinessException(
        ErrorCode.ERASURE_NOT_AVAILABLE,
        'Erasing is not switched on for this server',
      );
    }
  }

  private decided(result: ErasureDecisionResult, next: DataErasureStatus): ErasureRequestRecord {
    if (result.kind === 'not_found') throw notFound();
    if (result.kind === 'not_requester') {
      throw new BusinessException(ErrorCode.FORBIDDEN, 'Whoever asked takes the request back');
    }
    if (result.kind === 'wrong_status') {
      DATA_ERASURE_STATE_MACHINE.assertTransition(result.status, next);
      throw new BusinessException(ErrorCode.INVALID_STATE_TRANSITION, 'The request was changed');
    }
    this.logger.log(`Erasure request ${result.record.id} is ${result.record.status}`);
    return result.record;
  }

  private text(text: string, field: string, bounds: { min: number; max: number }): string {
    const problem = grievanceTextProblem(text, bounds);
    if (problem) {
      throw new BusinessException(ErrorCode.ERASURE_TEXT_INVALID, `${field}: ${problem}`);
    }
    return text;
  }
}

function notFound(): BusinessException {
  return new BusinessException(ErrorCode.ERASURE_REQUEST_NOT_FOUND, 'Erasure request not found');
}
