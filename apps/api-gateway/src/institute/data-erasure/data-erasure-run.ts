import type { LoggerService } from '@nestjs/common';
import type { AuditEmitter } from '@roviq/audit';
import type { ErasureRowKey } from '@roviq/common-types';
import { SYSTEM_USER_ID } from '@roviq/database';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import type { FileSweeper } from '../../files/file-sweeper';
import type { ErasureRepository, ErasureRunInfo } from './erasure.repository';

export interface ErasureRunDeps {
  repo: ErasureRepository;
  sweeper: Pick<FileSweeper, 'purge'>;
  eventBus: Pick<EventBusService, 'emit'>;
  audit: Pick<AuditEmitter, 'emit'>;
  /** Read at every start, so a request approved earlier does not run once it is off. */
  executionEnabled: () => boolean;
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>;
}

/** The steps of one erasure run. Logs carry ids, keys and counts only. */
export class DataErasureRun {
  constructor(private readonly deps: ErasureRunDeps) {}

  async begin(tenantId: string, requestId: string): Promise<ErasureRunInfo | null> {
    if (!this.deps.executionEnabled()) {
      this.deps.logger.warn({ tenantId }, `Erasure ${requestId} not run: execution is off`);
      return null;
    }
    return this.deps.repo.begin(tenantId, requestId);
  }

  async erase(tenantId: string, requestId: string, key: ErasureRowKey): Promise<void> {
    try {
      await this.deps.repo.erase(tenantId, requestId, key);
    } catch (err) {
      this.deps.logger.error({ err, tenantId }, `Erasure ${requestId}: ${key} was not erased`);
      throw err;
    }
  }

  /** How many files are left: still used by a record, or not removable right now. */
  async purgeFiles(
    tenantId: string,
    requestId: string,
  ): Promise<{ inUse: number; failed: number }> {
    const { repo, sweeper } = this.deps;
    let inUse = 0;
    let failed = 0;
    for (const fileId of await repo.pendingFiles(tenantId, requestId)) {
      try {
        const result = await sweeper.purge([fileId]);
        if (result.inUse.length > 0) inUse += 1;
        else await repo.fileGone(tenantId, requestId, fileId, result.removed.length > 0);
      } catch (err) {
        this.deps.logger.error({ err, tenantId }, `Erasure ${requestId}: a file was not removed`);
        failed += 1;
      }
    }
    return { inUse, failed };
  }

  async complete(tenantId: string, requestId: string): Promise<void> {
    const done = await this.deps.repo.complete(tenantId, requestId);
    if (!done) throw new Error('The request is in no run');
    const { studentProfileId, report } = done;
    await this.deps.audit.emit({
      scope: 'institute',
      tenantId,
      resellerId: null,
      userId: SYSTEM_USER_ID,
      actorId: SYSTEM_USER_ID,
      impersonatorId: null,
      impersonationSessionId: null,
      action: 'completeDataErasure',
      actionType: 'DELETE',
      entityType: 'Student',
      entityId: studentProfileId,
      changes: null,
      metadata: { requestId, report },
      correlationId: requestId,
      source: 'api-gateway',
      syntheticOrigin: 'workflow:data-erasure',
    });
    this.deps.eventBus.emit(EVENT_PATTERNS.DATA_ERASURE.completed, {
      tenantId,
      requestId,
      studentProfileId,
    });
    this.deps.logger.log({ tenantId }, `Erasure ${requestId} completed`);
  }

  async fail(tenantId: string, requestId: string, failureCode: string): Promise<void> {
    const studentProfileId = await this.deps.repo.fail(tenantId, requestId, failureCode);
    if (!studentProfileId) return;
    this.deps.eventBus.emit(EVENT_PATTERNS.DATA_ERASURE.failed, {
      tenantId,
      requestId,
      studentProfileId,
    });
    this.deps.logger.warn({ tenantId }, `Erasure ${requestId} failed: ${failureCode}`);
  }
}
