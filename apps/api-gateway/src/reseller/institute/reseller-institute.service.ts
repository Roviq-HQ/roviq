import { Injectable } from '@nestjs/common';
import { BusinessException, ErrorCode, type ResellerContext } from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { isUUID } from 'class-validator';
import { InstituteGroupService } from '../../institute/institute-group/institute-group.service.ts';
import { buildAcademicTree } from '../../institute/management/academic-tree.ts';
import { InstituteService } from '../../institute/management/institute.service.ts';
import type { AcademicTreeModel } from '../../institute/management/models/academic-tree.model.ts';
import { InstituteRepository } from '../../institute/management/repositories/institute.repository.ts';
import { assertStatusChanged, assertStatusIs } from '../../institute/management/status-change.ts';
import type { ResellerCreateInstituteRequestInput } from './dto/reseller-create-institute-request.input.ts';
import type { ResellerInstituteFilterInput } from './dto/reseller-institute-filter.input.ts';
import { ResellerAcademicRepository } from './repositories/reseller-academic.repository.ts';

@Injectable()
export class ResellerInstituteService {
  constructor(
    private readonly instituteRepo: InstituteRepository,
    private readonly instituteService: InstituteService,
    private readonly groupService: InstituteGroupService,
    private readonly eventBus: EventBusService,
    private readonly academicRepo: ResellerAcademicRepository,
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
    const pendingRecord = assertStatusChanged(
      await this.instituteRepo.updateStatus(record.id, record.status, 'PENDING_APPROVAL'),
    );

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

  /** The academic structure of one of the reseller's institutes, read-only. */
  async getAcademicTree(ctx: ResellerContext, id: string): Promise<AcademicTreeModel> {
    const rows = await this.academicRepo.findAcademicTreeRows(ctx, id);
    if (!rows) {
      throw new BusinessException(ErrorCode.INSTITUTE_NOT_FOUND, `Institute ${id} not found`);
    }
    return buildAcademicTree(id, rows);
  }

  /**
   * Suspend an active institute — full_management tier only. A billing suspension is taken over
   * instead, so that a later payment does not lift it.
   */
  async suspend(id: string, reason?: string) {
    const institute = await this.findById(id);
    if (institute.status === 'SUSPENDED' && institute.suspensionSource === 'BILLING') {
      return assertStatusChanged(
        await this.instituteRepo.changeSuspensionSource(id, 'BILLING', 'RESELLER'),
      );
    }
    assertStatusIs(institute.status, 'ACTIVE');

    const record = assertStatusChanged(await this.instituteRepo.suspend(id, 'ACTIVE', 'RESELLER'));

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

  /**
   * Reactivate an institute the reseller suspended — full_management tier only. A suspension
   * the platform or billing set (or one with no recorded source) is not the reseller's to lift.
   */
  async reactivate(id: string) {
    const institute = await this.findById(id);
    assertStatusIs(institute.status, 'SUSPENDED');
    if (institute.suspensionSource !== 'RESELLER') {
      throw new BusinessException(
        ErrorCode.INVALID_STATE_TRANSITION,
        'Only a suspension the reseller set can be lifted by the reseller',
      );
    }

    const record = assertStatusChanged(await this.instituteRepo.liftSuspension(id, 'RESELLER'));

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
