import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import { Connection } from '@temporalio/client';
import { NativeConnection, type State, Worker } from '@temporalio/worker';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import type { IdentityService } from '../../../../auth/identity.service.ts';
import * as workflows from '../admission.workflows.ts';
import { OFFER_EXPIRY_SCHEDULE_ID } from '../offer-expiry.schedule.ts';
import { StudentAdmissionWorkerService } from '../student-admission.worker.ts';

const { ensureSchedule } = vi.hoisted(() => ({ ensureSchedule: vi.fn() }));
vi.mock('../offer-expiry.schedule.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../offer-expiry.schedule.ts')>()),
  ensureOfferExpirySchedule: ensureSchedule,
}));
vi.mock('../student-admission.workflows-path.ts', () => ({
  studentAdmissionWorkflowsPath: () => '/workflows/admission.workflows',
}));

function buildService() {
  return new StudentAdmissionWorkerService(
    new ConfigService({
      STUDENT_ADMISSION_WORKER_ENABLED: 'true',
      DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none',
    }),
    createMock<EventBusService>(),
    createMock<IdentityService>(),
  );
}

describe('StudentAdmissionWorkerService', () => {
  let error: MockInstance<Logger['error']>;
  let clientClose: ReturnType<typeof vi.fn<() => Promise<void>>>;

  beforeEach(() => {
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
    vi.restoreAllMocks();
  });

  it('should run the admission activities and the offer expiry in one worker', async () => {
    const service = buildService();
    service.onModuleInit();
    await service.onModuleDestroy();

    const options = vi.mocked(Worker.create).mock.calls[0]?.[0];
    expect(Object.keys(options?.activities ?? {})).toEqual(
      expect.arrayContaining(['expireOffers', 'admitStudent', 'updateApplicationEnrolled']),
    );
    expect(ensureSchedule).toHaveBeenCalledTimes(1);
    expect(clientClose).toHaveBeenCalledTimes(1);
  });

  it('should export both workflows from the bundled module', () => {
    expect(Object.keys(workflows).sort()).toEqual([
      'StudentAdmissionWorkflow',
      'expireAdmissionOffers',
    ]);
  });

  it('should keep the worker running when only the schedule fails', async () => {
    ensureSchedule.mockRejectedValue(new Error('schedule rejected'));
    const service = buildService();
    service.onModuleInit();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        { err: new Error('schedule rejected') },
        `Offer expiry schedule ${OFFER_EXPIRY_SCHEDULE_ID} could not be created or updated`,
      ),
    );
    expect(service.workerStatus).toBe('running');
    expect(clientClose).toHaveBeenCalledTimes(1);
    await service.onModuleDestroy();
  });
});
