import { Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { isUUID } from 'class-validator';
import { InstituteGroupService } from '../../institute/institute-group/institute-group.service';
import { InstituteService } from '../../institute/management/institute.service';
import { InstituteRepository } from '../../institute/management/repositories/institute.repository';
import type { ResellerCreateInstituteRequestInput } from './dto/reseller-create-institute-request.input';
import type { ResellerInstituteFilterInput } from './dto/reseller-institute-filter.input';

@Injectable()
export class ResellerInstituteService {
  constructor(
    private readonly instituteRepo: InstituteRepository,
    private readonly instituteService: InstituteService,
    private readonly groupService: InstituteGroupService,
    private readonly eventBus: EventBusService,
  ) {}

  private getResellerId(): string {
    const { resellerId } = getRequestContext();
    if (!resellerId) throw new BusinessException(ErrorCode.FORBIDDEN, 'Reseller scope required');
    return resellerId;
  }

  /** Create institute request with status=pending_approval. Does NOT trigger Temporal. */
  async createRequest(input: ResellerCreateInstituteRequestInput) {
    const { userId } = getRequestContext();
    const resellerId = this.getResellerId();
    // SECURITY: create() runs as admin; an unchecked groupId would join another reseller's group.
    if (input.groupId) await this.groupService.assertOwnedByReseller(resellerId, input.groupId);

    const record = await this.instituteService.insertWithFirstAdmin({
      ...input,
      resellerId,
      isDemo: false,
    });

    // Override status to PENDING_APPROVAL (repo defaults to ACTIVE)
    const pendingRecord = await this.instituteRepo.updateStatus(record.id, 'PENDING_APPROVAL');

    // Spread the full record so `adminInstituteApprovalRequested` (typed as
    // InstituteModel) can resolve any selected field.
    this.eventBus.emit(EVENT_PATTERNS.INSTITUTE.approval_requested, {
      ...pendingRecord,
      tenantId: pendingRecord.id,
      requestedBy: userId,
    });

    return pendingRecord;
  }

  /** List institutes scoped to reseller via RLS */
  async list(filter: ResellerInstituteFilterInput) {
    const resellerId = this.getResellerId();
    if (filter.groupId && filter.ungrouped) {
      throw new BusinessException(
        ErrorCode.VALIDATION_FAILED,
        'groupId and ungrouped cannot be used together',
      );
    }
    const limit = filter.first ?? 20;

    const { records, total } = await this.instituteRepo.searchByReseller(resellerId, {
      ...filter,
      first: limit + 1,
    });

    const hasNextPage = records.length > limit;
    const nodes = hasNextPage ? records.slice(0, limit) : records;
    const edges = nodes.map((record) => ({
      node: record,
      cursor: record.cursor,
    }));

    return {
      edges,
      pageInfo: {
        hasNextPage,
        hasPreviousPage: !!filter.after,
        startCursor: edges[0]?.cursor,
        endCursor: edges[edges.length - 1]?.cursor,
      },
      totalCount: total,
    };
  }

  /** Get institute by ID, scoped to reseller */
  async findById(id: string) {
    const resellerId = this.getResellerId();
    const record = await this.instituteRepo.findByReseller(resellerId, id);
    if (!record) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
    }
    return record;
  }

  /** Whether the institute is one of the reseller's, read under the reseller's own role. */
  async isOwn(resellerId: string, id: string): Promise<boolean> {
    return isUUID(id) && (await this.instituteRepo.findByReseller(resellerId, id)) !== null;
  }

  async assertOwn(resellerId: string, id: string): Promise<void> {
    if (!(await this.isOwn(resellerId, id))) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
    }
  }

  /** Suspend an active institute — full_management tier only */
  async suspend(id: string, reason?: string) {
    const institute = await this.findById(id);
    if (institute.status !== 'ACTIVE') {
      throw new BusinessException(
        ErrorCode.SETUP_NOT_COMPLETE,
        `Cannot suspend: status is ${institute.status}, must be ACTIVE`,
      );
    }

    const record = await this.instituteRepo.updateStatus(id, 'SUSPENDED');

    this.eventBus.emit(EVENT_PATTERNS.INSTITUTE.suspended, {
      instituteId: id,
      tenantId: id,
      resellerId: this.getResellerId(),
      previousStatus: 'ACTIVE',
      reason,
      scope: 'reseller',
    });

    return record;
  }

  /** Reactivate a suspended institute — full_management tier only */
  async reactivate(id: string) {
    const institute = await this.findById(id);
    if (institute.status !== 'SUSPENDED') {
      throw new BusinessException(
        ErrorCode.SETUP_NOT_COMPLETE,
        `Cannot reactivate: status is ${institute.status}, must be SUSPENDED`,
      );
    }

    const record = await this.instituteRepo.updateStatus(id, 'ACTIVE');

    this.eventBus.emit(EVENT_PATTERNS.INSTITUTE.activated, {
      instituteId: id,
      tenantId: id,
      resellerId: this.getResellerId(),
      previousStatus: 'SUSPENDED',
      scope: 'reseller',
    });

    return record;
  }

  /** Aggregate stats across reseller's institutes */
  async getStatistics() {
    const resellerId = this.getResellerId();
    return this.instituteRepo.statisticsByReseller(resellerId);
  }
}
