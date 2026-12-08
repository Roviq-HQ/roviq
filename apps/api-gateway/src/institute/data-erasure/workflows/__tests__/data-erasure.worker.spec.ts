import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuditEmitter } from '@roviq/audit';
import type { EventBusService } from '@roviq/event-bus';
import { FakeStorageClient } from '@roviq/storage';
import { createMock } from '@roviq/testing';
import { Connection } from '@temporalio/client';
import { NativeConnection, type State, Worker } from '@temporalio/worker';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { DataErasureWorkerService } from '../data-erasure.worker.ts';
import * as workflows from '../data-erasure.workflows.ts';
import { DATA_RETENTION_SCHEDULE_ID } from '../data-retention.schedule.ts';

const { ensureSchedule } = vi.hoisted(() => ({ ensureSchedule: vi.fn() }));
vi.mock('../data-retention.schedule.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data-retention.schedule.ts')>()),
  ensureDataRetentionSchedule: ensureSchedule,
}));
vi.mock('../data-erasure.workflows-path.ts', () => ({
  dataErasureWorkflowsPath: () => '/workflows/data-erasure.workflows',
}));

function buildService() {
  return new DataErasureWorkerService(
    new ConfigService({
      DATA_ERASURE_WORKER_ENABLED: 'true',
      DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none',
    }),
    new FakeStorageClient(),
    createMock<EventBusService>(),
    createMock<AuditEmitter>(),
  );
}

describe('DataErasureWorkerService', () => {
  let error: MockInstance<Logger['error']>;
  let clientClose: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
    // ConfigService prefers process.env; a developer's .env must not decide the flag.
    vi.stubEnv('DATA_ERASURE_WORKER_ENABLED', undefined);
    ensureSchedule.mockReset();
    error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Pool.prototype, 'end').mockResolvedValue(undefined);
    vi.spyOn(NativeConnection, 'connect').mockResolvedValue(
      createMock<NativeConnection>({ close: vi.fn(async () => {}) }),
    );
    clientClose = vi.fn(async () => {});
    vi.spyOn(Connection, 'connect').mockResolvedValue(
      createMock<Connection>({ close: clientClose }),
    );
    let state: State = 'RUNNING';
    let stop = () => {};
    const stopped = new Promise<void>((resolve) => {
      stop = resolve;
    });
    vi.spyOn(Worker, 'create').mockResolvedValue(
      createMock<Worker>({
        run: vi.fn(() => stopped),
        shutdown: vi.fn(() => {
          state = 'STOPPED';
          stop();
        }),
        getState: vi.fn(() => state),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('should run the erasure and retention activities and keep the schedule', async () => {
    const service = buildService();
    service.onModuleInit();
    await service.onModuleDestroy();

    const options = vi.mocked(Worker.create).mock.calls[0]?.[0];
    expect(Object.keys(options?.activities ?? {})).toEqual(
      expect.arrayContaining([
        'listRetentionInstitutes',
        'eraseRetainedData',
        'beginErasure',
        'eraseItem',
        'purgeErasedFiles',
        'storeErasureResult',
        'announceErasure',
        'failErasure',
      ]),
    );
    expect(ensureSchedule).toHaveBeenCalledTimes(1);
    expect(clientClose).toHaveBeenCalledTimes(1);
  });

  it('should refuse every step while execution is not enabled, before any query', async () => {
    vi.stubEnv('DATA_ERASURE_EXECUTION', undefined);
    const connect = vi.spyOn(Pool.prototype, 'connect');
    const query = vi.spyOn(Pool.prototype, 'query');
    const service = buildService();
    service.onModuleInit();
    await vi.waitFor(() => expect(Worker.create).toHaveBeenCalled());
    const created = vi.mocked(Worker.create).mock.calls[0]?.[0].activities;
    const eraseItem = new Map(Object.entries(created ?? {})).get('eraseItem');
    await expect(eraseItem({ tenantId: 't', requestId: 'r' }, 'PHOTO')).rejects.toMatchObject({
      type: 'EXECUTION_OFF',
      nonRetryable: true,
    });
    expect(connect).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    await service.onModuleDestroy();
  });

  it('should not start without the flag', async () => {
    const service = new DataErasureWorkerService(
      new ConfigService({ DATA_ERASURE_WORKER_ENABLED: 'false' }),
      new FakeStorageClient(),
      createMock<EventBusService>(),
      createMock<AuditEmitter>(),
    );
    service.onModuleInit();
    expect(service.workerStatus).toBe('disabled');
    expect(Worker.create).not.toHaveBeenCalled();
    await service.onModuleDestroy();
  });

  it('should export the workflows from the bundled module', () => {
    expect(Object.keys(workflows).sort()).toEqual(['applyDataRetention', 'eraseStudentData']);
  });

  it('should keep the worker running when only the schedule fails', async () => {
    ensureSchedule.mockRejectedValue(new Error('schedule rejected'));
    const service = buildService();
    service.onModuleInit();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        { err: new Error('schedule rejected') },
        `Retention schedule ${DATA_RETENTION_SCHEDULE_ID} could not be created or updated`,
      ),
    );
    expect(service.workerStatus).toBe('running');
    expect(clientClose).toHaveBeenCalledTimes(1);
    await service.onModuleDestroy();
  });
});
