import type { LoggerService } from '@nestjs/common';
import type { AuditEmitter } from '@roviq/audit';
import type { ErasureRowKey } from '@roviq/common-types';
import { SYSTEM_USER_ID } from '@roviq/database';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import type { FileSweeper } from '../../files/file-sweeper.ts';
import type { ErasureRepository, ErasureRunInfo } from './erasure.repository.ts';
import { withoutNumbers } from './erasure-report.ts';
import { ERASURE_FAILURE } from './workflows/data-erasure.types.ts';

export interface ErasureRunDeps {
  repo: ErasureRepository;
  sweeper: Pick<FileSweeper, 'purge'>;
  eventBus: Pick<EventBusService, 'emit'>;
  audit: Pick<AuditEmitter, 'emit'>;
  /** Read before every step, so nothing more is erased once it is off. */
  executionEnabled: () => boolean;
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>;
}

/** Execution was switched off while a run was going. */
export class ErasureExecutionOffError extends Error {}

/** The steps of one erasure run. Logs carry ids, keys and counts only. */
export class DataErasureRun {
  constructor(private readonly deps: ErasureRunDeps) {}

  async begin(tenantId: string, requestId: string): Promise<ErasureRunInfo | null> {
    if (!this.deps.executionEnabled()) {
      this.deps.logger.warn({ tenantId }, `Erasure ${requestId} not run: execution is off`);
      // A run that had begun ends, so it is not left half way; an approved one stays approved.
      await this.fail(tenantId, requestId, ERASURE_FAILURE.EXECUTION_OFF);
      return null;
    }
    return this.deps.repo.begin(tenantId, requestId);
  }

  async erase(tenantId: string, requestId: string, key: ErasureRowKey): Promise<void> {
    try {
      await this.deps.repo.erase(tenantId, requestId, key, () => this.assertOn());
    } catch (err) {
      this.deps.logger.error({ err, tenantId }, `Erasure ${requestId}: ${key} was not erased`);
      throw err;
    }
  }

  private assertOn(): void {
    if (!this.deps.executionEnabled()) throw new ErasureExecutionOffError('execution is off');
  }

  /** How many files could not be removed right now. A file a record uses is kept and reported. */
  async purgeFiles(tenantId: string, requestId: string): Promise<{ failed: number }> {
    const { repo, sweeper } = this.deps;
    let failed = 0;
    for (const fileId of await repo.pendingFiles(tenantId, requestId)) {
      this.assertOn();
      try {
        const result = await sweeper.purge([fileId]);
        const fate =
          result.removed.length > 0 ? 'removed' : result.inUse.length > 0 ? 'kept' : 'missing';
        await repo.fileDone(tenantId, requestId, fileId, fate);
      } catch (err) {
        this.deps.logger.error({ err, tenantId }, `Erasure ${requestId}: a file was not removed`);
        failed += 1;
      }
    }
    return { failed };
  }

  async store(tenantId: string, requestId: string): Promise<void> {
    await this.deps.repo.complete(tenantId, requestId);
    const done = await this.deps.repo.result(tenantId, requestId);
    if (!done) throw new Error('The request is in no run');
  }

  /** Tells the audit log and the event stream what is stored; safe to repeat until both took it. */
  async announce(tenantId: string, requestId: string): Promise<void> {
    const done = await this.deps.repo.result(tenantId, requestId);
    if (!done) throw new Error('The request is not completed');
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
      // More people read the audit log than decide about a request.
      metadata: { requestId, report: withoutNumbers(report) },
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
