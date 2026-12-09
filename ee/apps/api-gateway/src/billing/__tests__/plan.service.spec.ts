import { ErrorCode } from '@roviq/common-types';
import { BillingInterval } from '@roviq/ee-billing-types';
import { requestContext } from '@roviq/request-context';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanService } from '../reseller/plan.service.ts';

const TEST_CTX: import('@roviq/request-context').RequestContext = {
  userId: 'test-user-1',
  tenantId: 'tenant-1',
  resellerId: null,
  scope: 'institute',
  impersonatorId: null,
  correlationId: 'test',
};

function createMockRepo() {
  return {
    findById: vi.fn(),
    findByCode: vi.fn(),
    findByResellerId: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  };
}

function createMockEventBus() {
  return { emit: vi.fn() };
}

/** Create PlanService with mock DI — avoids type assertions */
function createService(
  repo: ReturnType<typeof createMockRepo>,
  eventBus: ReturnType<typeof createMockEventBus>,
): PlanService {
  const svc = Object.create(PlanService.prototype) as PlanService;
  Object.assign(svc, { repo, eventBus, logger: { warn: vi.fn() } });
  return svc;
}

describe('PlanService', () => {
  let service: PlanService;
  let repo: ReturnType<typeof createMockRepo>;
  let eventBus: ReturnType<typeof createMockEventBus>;

  beforeEach(() => {
    repo = createMockRepo();
    eventBus = createMockEventBus();
    service = createService(repo, eventBus);
  });

  describe('createPlan', () => {
    it('should reject duplicate code per reseller', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.findByCode.mockResolvedValue({ id: 'existing-plan', code: 'PRO' });

        await expect(
          service.createPlan('reseller-1', {
            name: { en: 'Pro' },
            code: 'PRO',
            interval: BillingInterval.MONTHLY,
            amount: 99900n,
            entitlements: {
              maxStudents: null,
              maxStaff: null,
              maxStorageMb: null,
              auditLogRetentionDays: 90,
              features: [],
            },
          }),
        ).rejects.toThrow(/already exists/);
      }));

    it('should create plan when code is unique', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.findByCode.mockResolvedValue(null);
        repo.create.mockResolvedValue({ id: 'new-plan', name: { en: 'Pro' }, code: 'PRO' });

        const result = await service.createPlan('reseller-1', {
          name: { en: 'Pro' },
          code: 'PRO',
          interval: BillingInterval.MONTHLY,
          amount: 99900n,
          entitlements: {
            maxStudents: null,
            maxStaff: null,
            maxStorageMb: null,
            auditLogRetentionDays: 90,
            features: [],
          },
        });

        expect(result.id).toBe('new-plan');
        expect(repo.create).toHaveBeenCalledWith(
          'reseller-1',
          expect.objectContaining({ code: 'PRO', resellerId: 'reseller-1' }),
        );
      }));
  });

  describe('updatePlan', () => {
    it('should pass version for optimistic concurrency', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.update.mockResolvedValue({
          kind: 'ok',
          plan: { id: 'plan-1', version: 3 },
          entitlementsChangedFor: [],
        });

        await service.updatePlan('reseller-1', 'plan-1', { version: 2, name: { en: 'Updated' } });

        expect(repo.update).toHaveBeenCalledWith(
          'reseller-1',
          'plan-1',
          expect.objectContaining({ name: { en: 'Updated' } }),
          2,
        );
        expect(eventBus.emit.mock.calls).toEqual([['BILLING.plan.updated', { id: 'plan-1' }]]);
      }));

    it('should tell each subscribed institute when the entitlements changed', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.update.mockResolvedValue({
          kind: 'ok',
          plan: { id: 'plan-1', version: 3 },
          entitlementsChangedFor: ['tenant-a', 'tenant-b'],
        });

        await service.updatePlan('reseller-1', 'plan-1', {
          version: 2,
          entitlements: {
            maxStudents: 10,
            maxStaff: 5,
            maxStorageMb: 512,
            auditLogRetentionDays: 90,
            features: ['examination.report_cards'],
          },
        });

        expect(eventBus.emit.mock.calls).toEqual([
          ['BILLING.plan.updated', { id: 'plan-1' }],
          ['BILLING.plan.entitlements_changed', { planId: 'plan-1', tenantId: 'tenant-a' }],
          ['BILLING.plan.entitlements_changed', { planId: 'plan-1', tenantId: 'tenant-b' }],
        ]);
      }));
  });

  it.each([
    ['not_found', ErrorCode.PLAN_NOT_FOUND],
    ['stale', ErrorCode.CONCURRENT_MODIFICATION],
  ])('updatePlan should refuse %s without an event', async (kind, code) => {
    repo.update.mockResolvedValue({ kind });

    await expect(service.updatePlan('reseller-1', 'plan-1', { version: 2 })).rejects.toMatchObject({
      code,
    });
    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  describe('deletePlan', () => {
    it('should delete and emit the event', async () => {
      repo.softDelete.mockResolvedValue('ok');

      await service.deletePlan('reseller-1', 'plan-1');

      expect(repo.softDelete).toHaveBeenCalledWith('reseller-1', 'plan-1');
      expect(eventBus.emit).toHaveBeenCalledWith('BILLING.plan.deleted', { id: 'plan-1' });
    });

    it.each([
      ['not_found', ErrorCode.PLAN_NOT_FOUND, 404],
      ['has_history', ErrorCode.PLAN_HAS_HISTORY, 422],
    ])('should refuse %s without an event', async (result, code, status) => {
      repo.softDelete.mockResolvedValue(result);

      const refusal = await service.deletePlan('reseller-1', 'plan-1').catch((e) => e);

      expect(refusal).toMatchObject({ code });
      expect(refusal.getStatus()).toBe(status);
      expect(eventBus.emit).not.toHaveBeenCalled();
    });
  });

  describe('archivePlan and restorePlan', () => {
    it.each([
      ['archivePlan', 'archive', 'already_there', ErrorCode.PLAN_ALREADY_ARCHIVED, 409],
      ['restorePlan', 'restore', 'already_there', ErrorCode.PLAN_NOT_ARCHIVED, 409],
      ['archivePlan', 'archive', 'not_found', ErrorCode.PLAN_NOT_FOUND, 404],
      ['restorePlan', 'restore', 'not_found', ErrorCode.PLAN_NOT_FOUND, 404],
    ] as const)(
      '%s should refuse when %s answers %s',
      async (method, repoMethod, kind, code, status) => {
        repo[repoMethod].mockResolvedValue({ kind });

        const refusal = await service[method]('reseller-1', 'plan-1').catch((e) => e);

        expect(refusal).toMatchObject({ code });
        expect(refusal.getStatus()).toBe(status);
        expect(eventBus.emit).not.toHaveBeenCalled();
      },
    );
  });

  describe('getPlan', () => {
    it('should throw when plan not found', async () => {
      repo.findById.mockResolvedValue(null);
      await expect(service.getPlan('reseller-1', 'nonexistent')).rejects.toThrow(/not found/);
    });

    it('should return plan when found', async () => {
      repo.findById.mockResolvedValue({ id: 'plan-1', name: { en: 'Pro' } });
      const result = await service.getPlan('reseller-1', 'plan-1');
      expect(result.id).toBe('plan-1');
    });
  });
});
