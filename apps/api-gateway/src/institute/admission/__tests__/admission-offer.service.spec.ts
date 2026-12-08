/** ROV-270: what a lost race answers, and job failures; the refusals run in offer-expiry.integration.spec. */
import { ConfigService } from '@nestjs/config';
import { AdmissionApplicationStatus, ErrorCode } from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnInstituteRepository } from '../../management/repositories/own-institute.repository.ts';
import type { InstituteRecord } from '../../management/repositories/types.ts';
import { AdmissionService } from '../admission.service.ts';
import type { AdmissionReadRepository } from '../admission-read.repository.ts';
import type { OfferExpiryRepository } from '../offer-expiry.repository.ts';
import { OfferExpiry } from '../offer-expiry.ts';
import type { AdmissionRepository } from '../repositories/admission.repository.ts';
import type { ApplicationOfferState } from '../repositories/types.ts';

vi.mock('@roviq/request-context', () => ({
  getRequestContext: () => ({ tenantId: 'tenant-1', userId: 'user-1', correlationId: 'test' }),
}));

const { OFFER_MADE, OFFER_ACCEPTED, EXPIRED, WITHDRAWN } = AdmissionApplicationStatus;
const OPEN: ApplicationOfferState = {
  status: OFFER_MADE,
  // Far ahead: the tests below also set the clock.
  offerExpiresAt: new Date('2100-01-01T00:00:00Z'),
};

/** A service whose guarded write matches nothing; the second read answers `afterwards`. */
function lostRace(
  afterwards: ApplicationOfferState | null,
  ownInstitute = createMock<OwnInstituteRepository>(),
) {
  const emit = vi.fn();
  const updateApplicationIfStatus = vi.fn<AdmissionRepository['updateApplicationIfStatus']>(
    async () => null,
  );
  const repository = createMock<AdmissionRepository>({
    findApplicationOfferState: vi
      .fn<AdmissionRepository['findApplicationOfferState']>()
      .mockResolvedValueOnce(OPEN)
      .mockResolvedValueOnce(afterwards),
    updateApplicationIfStatus,
  });
  const service = new AdmissionService(
    repository,
    createMock<EventBusService>({ emit }),
    createMock<AdmissionReadRepository>(),
    new ConfigService(),
    ownInstitute,
  );
  return { service, emit, updateApplicationIfStatus };
}

describe('AdmissionService offers', () => {
  it.each([
    [
      'the job expired it',
      { status: EXPIRED, offerExpiresAt: new Date(0) },
      ErrorCode.OFFER_EXPIRED,
    ],
    [
      'the deadline passed meanwhile',
      { status: OFFER_MADE, offerExpiresAt: new Date(0) },
      ErrorCode.OFFER_EXPIRED,
    ],
    [
      'somebody withdrew it',
      { status: WITHDRAWN, offerExpiresAt: new Date(0) },
      ErrorCode.CONCURRENT_MODIFICATION,
    ],
    ['it was deleted', null, ErrorCode.APPLICATION_NOT_FOUND],
  ])('should say why an accept lost when %s, and emit nothing', async (_label, state, code) => {
    const { service, emit, updateApplicationIfStatus } = lostRace(state);

    await expect(
      service.updateApplication('app-1', { status: OFFER_ACCEPTED }),
    ).rejects.toMatchObject({ code });

    // The write carried the deadline guard.
    expect(updateApplicationIfStatus.mock.calls[0]?.[4]).toBeInstanceOf(Date);
    expect(emit).not.toHaveBeenCalled();
  });

  it('should not guard another transition with the deadline', async () => {
    const { service, updateApplicationIfStatus } = lostRace(OPEN);

    await expect(service.updateApplication('app-1', { status: WITHDRAWN })).rejects.toMatchObject({
      code: ErrorCode.CONCURRENT_MODIFICATION,
    });

    expect(updateApplicationIfStatus.mock.calls[0]?.[4]).toBeUndefined();
  });

  describe('the clock of one request', () => {
    const KOLKATA = createMock<InstituteRecord>({ timezone: 'Asia/Kolkata' });
    /** 30 November 2026 ends at 18:30 UTC in Asia/Kolkata. */
    const BEFORE_MIDNIGHT = new Date('2026-11-30T18:29:59.900Z');
    const AFTER_MIDNIGHT = new Date('2026-11-30T18:30:00.100Z');

    afterEach(() => {
      vi.useRealTimers();
    });

    /** Reading the institute takes until `later`. */
    function instituteReadUntil(later: Date) {
      return createMock<OwnInstituteRepository>({
        find: async () => {
          vi.setSystemTime(later);
          return KOLKATA;
        },
      });
    }

    it('should guard a moved deadline with the time the request started', async () => {
      vi.useFakeTimers({ now: BEFORE_MIDNIGHT });
      const { service, updateApplicationIfStatus } = lostRace(
        { status: EXPIRED, offerExpiresAt: new Date(0) },
        instituteReadUntil(AFTER_MIDNIGHT),
      );

      await expect(service.extendApplicationOffer('app-1', '2026-12-05')).rejects.toMatchObject({
        code: ErrorCode.OFFER_EXPIRED,
      });

      expect(updateApplicationIfStatus.mock.calls).toEqual([
        [
          'tenant-1',
          'app-1',
          OFFER_MADE,
          { offerExpiresAt: new Date('2026-12-05T18:29:59.999Z'), updatedBy: 'user-1' },
          BEFORE_MIDNIGHT,
        ],
      ]);
    });

    it('should take today as the day the request started, also when midnight passes', async () => {
      vi.useFakeTimers({ now: BEFORE_MIDNIGHT });
      const { service, updateApplicationIfStatus } = lostRace(
        { status: EXPIRED, offerExpiresAt: new Date(0) },
        instituteReadUntil(AFTER_MIDNIGHT),
      );

      await expect(service.extendApplicationOffer('app-1', '2026-11-30')).rejects.toMatchObject({
        code: ErrorCode.OFFER_EXPIRED,
      });

      expect(updateApplicationIfStatus.mock.calls[0]?.[3]).toEqual({
        offerExpiresAt: new Date('2026-11-30T18:29:59.999Z'),
        updatedBy: 'user-1',
      });
    });

    it('should refuse the institute day that ended, while it is still that day in UTC', async () => {
      vi.useFakeTimers({ now: AFTER_MIDNIGHT });
      const { service, updateApplicationIfStatus } = lostRace(
        OPEN,
        instituteReadUntil(AFTER_MIDNIGHT),
      );

      await expect(service.extendApplicationOffer('app-1', '2026-11-30')).rejects.toMatchObject({
        code: ErrorCode.OFFER_DEADLINE_INVALID,
      });
      expect(updateApplicationIfStatus).not.toHaveBeenCalled();
    });
  });
});

describe('OfferExpiry', () => {
  it('should finish the other institutes, then fail, when one institute fails', async () => {
    const emit = vi.fn();
    const logger = { log: vi.fn(), error: vi.fn() };
    const failure = new Error('connection lost');
    const repo = createMock<OfferExpiryRepository>({
      tenantsWithOverdueOffers: async () => ['tenant-1', 'tenant-2'],
      expireOverdue: async (tenantId: string) => {
        if (tenantId === 'tenant-1') throw failure;
        return ['app-2'];
      },
    });

    await expect(
      new OfferExpiry(repo, createMock<EventBusService>({ emit }), logger).expireAll(new Date()),
    ).rejects.toThrow('Offer expiry failed for 1 institutes');

    expect(emit.mock.calls.map(([, payload]) => payload)).toEqual([
      { applicationId: 'app-2', oldStatus: OFFER_MADE, newStatus: EXPIRED, tenantId: 'tenant-2' },
    ]);
    expect(logger.error).toHaveBeenCalledWith(
      { err: failure, tenantId: 'tenant-1' },
      'Expiring the offers of an institute failed',
    );
  });

  it('should send the other events and not fail when one event fails', async () => {
    const failure = new Error('bus is down');
    const emit = vi.fn<EventBusService['emit']>().mockImplementationOnce(() => {
      throw failure;
    });
    const logger = { log: vi.fn(), error: vi.fn() };
    const repo = createMock<OfferExpiryRepository>({
      tenantsWithOverdueOffers: async () => ['tenant-1'],
      expireOverdue: async () => ['app-1', 'app-2'],
    });

    await expect(
      new OfferExpiry(repo, createMock<EventBusService>({ emit }), logger).expireAll(new Date()),
    ).resolves.toEqual({ expired: 2, institutes: 1 });

    expect(emit.mock.calls.map(([, payload]) => payload)).toEqual(
      ['app-1', 'app-2'].map((applicationId) => ({
        applicationId,
        oldStatus: OFFER_MADE,
        newStatus: EXPIRED,
        tenantId: 'tenant-1',
      })),
    );
    expect(logger.error.mock.calls).toEqual([
      [
        { err: failure, tenantId: 'tenant-1' },
        'Application app-1 expired, but its status event could not be sent',
      ],
    ]);
  });
});
