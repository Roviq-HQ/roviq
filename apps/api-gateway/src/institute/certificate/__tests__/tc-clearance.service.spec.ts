/**
 * ROV-274: the rules of a department clearance decision, with the repository mocked. The lock,
 * the write and the role conditions against the database are in tc-clearance.integration.spec.ts.
 */
import { createMongoAbility } from '@casl/ability';
import type { ConfigService } from '@nestjs/config';
import {
  type AbilityRule,
  type AppAbility,
  ErrorCode,
  type InstituteContext,
  TcStatus,
} from '@roviq/common-types';
import type { TcClearances } from '@roviq/database';
import type { EventBusService } from '@roviq/event-bus';
import type { TemporalClientService } from '@roviq/temporal';
import { createMock } from '@roviq/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CertificateService } from '../certificate.service.ts';
import type { CertificatePdfService } from '../certificate-pdf.service.ts';
import type { CertificateRepository } from '../repositories/certificate.repository.ts';
import type { TcRepository } from '../repositories/tc.repository.ts';
import type { TcClearanceWrite, TcDetailsRow } from '../repositories/tc.types.ts';

const ctx: InstituteContext = {
  _scope: 'institute',
  scope: 'institute',
  tenantId: 'tenant-1',
  userId: 'user-1',
  membershipId: 'membership-1',
  roleId: 'role-1',
  type: 'access',
};

const NOW = '2026-12-07T10:00:00.000Z';

const LIBRARIAN: AbilityRule[] = [
  { action: 'update', subject: 'TcClearance', conditions: { department: 'LIBRARY' } },
];

function abilityOf(rules: AbilityRule[]): AppAbility {
  return createMongoAbility<AppAbility>(rules);
}

function detailsRow(clearances: TcClearances): TcDetailsRow {
  return {
    id: 'tc-1',
    studentProfileId: 'student-1',
    tcSerialNumber: 'TC-REQ-1',
    academicYearId: 'year-1',
    status: TcStatus.CLEARANCE_PENDING,
    reason: 'Family relocation',
    tcData: {
      studentName: '',
      motherName: null,
      fatherOrGuardianName: null,
      nationality: null,
      socialCategory: 'GENERAL',
      dateOfBirthFigures: null,
      dateOfBirthWords: null,
      whetherFailed: '',
      subjectsStudied: '',
      classLastStudied: null,
      lastExamResult: '',
      qualifiedForPromotion: '',
      feesPaidUpTo: '',
      feeConcession: '',
      nccScoutGuide: '',
      dateOfLeaving: null,
      reasonForLeaving: '',
      totalWorkingDays: '',
      totalPresentDays: '',
      generalConduct: '',
      remarks: '',
      dateOfIssue: null,
    },
    clearances,
    pdfFileId: null,
    verificationToken: null,
    issuedAt: null,
    admissionNumber: 'ADM-1',
    isDuplicate: false,
    originalTcId: null,
    isCounterSigned: null,
    createdAt: new Date('2026-04-01T00:00:00Z'),
    studentFirstName: { en: 'Rajesh' },
    studentLastName: { en: 'Kumar' },
    standardName: { en: 'Class 5' },
    departmentOrder: ['LIBRARY', 'ACCOUNTS'],
  };
}

describe('CertificateService department clearance (unit)', () => {
  let service: CertificateService;
  let tcs: TcRepository;
  let temporal: TemporalClientService;
  /** What the decision wrote, when the locked TC held `stored`. */
  let written: TcClearanceWrite | undefined;

  function storedTc(status: TcStatus, clearances: TcClearances) {
    vi.mocked(tcs.writeClearance).mockImplementation(async (_ctx, data) => {
      written = data.decide({ status, clearances });
      return {
        ...written,
        studentProfileId: 'student-1',
        departmentOrder: ['LIBRARY', 'ACCOUNTS'],
      };
    });
    vi.mocked(tcs.findDetails).mockImplementation(async () =>
      detailsRow(written?.clearances ?? clearances),
    );
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    written = undefined;
    tcs = createMock<TcRepository>();
    temporal = createMock<TemporalClientService>();
    vi.mocked(tcs.findDeciderNames).mockResolvedValue([
      { userId: 'user-1', firstName: { en: 'Meena' }, lastName: { en: 'Rao' } },
    ]);
    vi.mocked(temporal.startWorkflowOnce).mockResolvedValue(true);
    const pdfs = createMock<CertificatePdfService>({ verificationUrl: vi.fn(() => null) });
    const config = createMock<ConfigService>({ get: vi.fn(() => 'tc-issuance-test') });
    service = new CertificateService(
      tcs,
      createMock<CertificateRepository>(),
      createMock<EventBusService>({ emit: vi.fn() }),
      config,
      pdfs,
      temporal,
    );
  });

  it('should record a hold with its note and keep the request waiting', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, {
      ACCOUNTS: { cleared: false },
      LIBRARY: { cleared: false },
    });

    const tc = await service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
      tcId: 'tc-1',
      department: 'LIBRARY',
      cleared: false,
      note: '  Two books not returned  ',
    });

    expect(written?.status).toBe(TcStatus.CLEARANCE_PENDING);
    expect(written?.clearances.LIBRARY).toEqual({
      cleared: false,
      by: 'user-1',
      at: NOW,
      notes: 'Two books not returned',
    });
    expect(written?.clearances.ACCOUNTS).toEqual({ cleared: false });
    expect(temporal.startWorkflowOnce).not.toHaveBeenCalled();
    // The decision alone: a department role may not read the TC data.
    expect(Object.keys(tc).sort()).toEqual(['clearances', 'id', 'status']);
    expect(tc.id).toBe('tc-1');
    expect(tc.status).toBe(TcStatus.CLEARANCE_PENDING);
    expect(tcs.findDetails).not.toHaveBeenCalled();
    // The institute's order, and the decider by name.
    expect(tc.clearances.map((entry) => entry.department)).toEqual(['LIBRARY', 'ACCOUNTS']);
    expect(tc.clearances[0]).toEqual({
      department: 'LIBRARY',
      cleared: false,
      decided: true,
      overridden: false,
      by: 'user-1',
      byFirstName: { en: 'Meena' },
      byLastName: { en: 'Rao' },
      at: NOW,
      notes: 'Two books not returned',
    });
    expect(tc.clearances[1]).toEqual({
      department: 'ACCOUNTS',
      cleared: false,
      decided: false,
      overridden: false,
      by: null,
      byFirstName: null,
      byLastName: null,
      at: null,
      notes: null,
    });
  });

  it('should complete the request and start its data once, when the last department clears', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, {
      ACCOUNTS: { cleared: true, by: 'user-2', at: '2026-12-01T10:00:00.000Z' },
      LIBRARY: { cleared: false, by: 'user-1', at: '2026-12-01T10:00:00.000Z', notes: 'Books' },
    });

    await service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
      tcId: 'tc-1',
      department: 'LIBRARY',
      cleared: true,
      note: null,
    });

    expect(written?.status).toBe(TcStatus.CLEARANCE_COMPLETE);
    expect(written?.clearances.LIBRARY).toEqual({
      cleared: true,
      by: 'user-1',
      at: NOW,
    });
    expect(temporal.startWorkflowOnce).toHaveBeenCalledTimes(1);
    expect(temporal.startWorkflowOnce).toHaveBeenCalledWith('TCDataPopulationWorkflow', {
      taskQueue: 'tc-issuance-test',
      workflowId: 'tc-populate:tc-1',
      workflowExecutionTimeout: '1 day',
      args: [{ tenantId: 'tenant-1', tcRegisterId: 'tc-1', studentProfileId: 'student-1' }],
    });
  });

  it('should still return the decision when the data population cannot be started', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, { LIBRARY: { cleared: false } });
    vi.mocked(temporal.startWorkflowOnce).mockRejectedValue(new Error('temporal unavailable'));

    const tc = await service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
      tcId: 'tc-1',
      department: 'LIBRARY',
      cleared: true,
    });

    expect(tc.id).toBe('tc-1');
    expect(tc.status).toBe(TcStatus.CLEARANCE_COMPLETE);
  });

  it('should refuse a department outside the caller’s rule before touching the TC', async () => {
    await expect(
      service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
        tcId: 'tc-1',
        department: 'ACCOUNTS',
        cleared: true,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    expect(tcs.writeClearance).not.toHaveBeenCalled();
  });

  it('should refuse a plain decision from a rule that names no department', async () => {
    for (const rules of [
      [{ action: 'manage', subject: 'TcClearance' }],
      [{ action: 'manage', subject: 'all' }],
    ] satisfies AbilityRule[][]) {
      await expect(
        service.recordTcClearance(ctx, abilityOf(rules), {
          tcId: 'tc-1',
          department: 'ACCOUNTS',
          cleared: true,
        }),
      ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    }
    expect(tcs.writeClearance).not.toHaveBeenCalled();
  });

  it('should refuse a department the request does not ask', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, { ACCOUNTS: { cleared: false } });

    await expect(
      service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
        tcId: 'tc-1',
        department: 'LIBRARY',
        cleared: true,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TC_CLEARANCE_DEPARTMENT_NOT_ON_REQUEST });
  });

  it('should refuse a decision on a TC that is not waiting for clearance', async () => {
    storedTc(TcStatus.GENERATED, { LIBRARY: { cleared: true, by: 'user-1' } });

    await expect(
      service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
        tcId: 'tc-1',
        department: 'LIBRARY',
        cleared: false,
        note: 'Second thoughts',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TC_NOT_AWAITING_CLEARANCE });
  });

  it('should answer TC_NOT_FOUND when the repository finds no TC', async () => {
    vi.mocked(tcs.writeClearance).mockResolvedValue(null);

    await expect(
      service.recordTcClearance(ctx, abilityOf(LIBRARIAN), {
        tcId: 'tc-x',
        department: 'LIBRARY',
        cleared: true,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TC_NOT_FOUND });
  });

  it('should store an override as cleared by the principal with the reason', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, {
      ACCOUNTS: { cleared: false, by: 'user-2', notes: 'Fees due' },
      LIBRARY: { cleared: true, by: 'user-3' },
    });

    await service.overrideTcClearance(ctx, {
      tcId: 'tc-1',
      department: 'ACCOUNTS',
      reason: '  Family hardship, fees waived by the managing committee  ',
    });

    expect(written).toEqual({
      status: TcStatus.CLEARANCE_COMPLETE,
      clearances: {
        ACCOUNTS: {
          cleared: true,
          overridden: true,
          by: 'user-1',
          at: NOW,
          notes: 'Family hardship, fees waived by the managing committee',
        },
        LIBRARY: { cleared: true, by: 'user-3' },
      },
    });
  });

  it('should refuse to override an entry that is already cleared', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, {
      ACCOUNTS: { cleared: true, by: 'user-2' },
      LIBRARY: { cleared: false },
    });

    await expect(
      service.overrideTcClearance(ctx, {
        tcId: 'tc-1',
        department: 'ACCOUNTS',
        reason: 'Clearing it again for no reason',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TC_CLEARANCE_ALREADY_CLEARED });
  });

  it('should refuse a department decision on an entry the principal cleared', async () => {
    storedTc(TcStatus.CLEARANCE_PENDING, {
      ACCOUNTS: {
        cleared: true,
        overridden: true,
        by: 'user-9',
        at: '2026-12-05T10:00:00.000Z',
        notes: 'Dues waived by the managing committee',
      },
      LIBRARY: { cleared: false },
    });
    const accountant = abilityOf([
      { action: 'update', subject: 'TcClearance', conditions: { department: 'ACCOUNTS' } },
    ]);

    await expect(
      service.recordTcClearance(ctx, accountant, {
        tcId: 'tc-1',
        department: 'ACCOUNTS',
        cleared: false,
        note: 'November fees still due',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.TC_CLEARANCE_ALREADY_CLEARED });
    expect(written).toBeUndefined();
  });

  it('should ask the repository only for the departments the caller decides for', async () => {
    vi.mocked(tcs.listClearanceRequests).mockResolvedValue([]);

    await service.tcClearanceRequests(ctx, abilityOf(LIBRARIAN));
    await service.tcClearanceRequests(ctx, abilityOf(LIBRARIAN), 'ACCOUNTS');
    await service.tcClearanceRequests(
      ctx,
      abilityOf([{ action: 'manage', subject: 'TcClearance' }]),
      'HOSTEL',
    );

    expect(
      vi.mocked(tcs.listClearanceRequests).mock.calls.map(([, departments]) => departments),
    ).toEqual([['LIBRARY'], [], ['HOSTEL']]);
  });
});
