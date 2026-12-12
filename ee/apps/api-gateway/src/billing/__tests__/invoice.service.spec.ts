import { requestContext } from '@roviq/request-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceRepository } from '../repositories/invoice.repository.ts';
import { InvoiceService } from '../reseller/invoice.service.ts';

type CreateForPeriodResult = Awaited<ReturnType<InvoiceRepository['createForPeriod']>>;

const TEST_CTX: import('@roviq/request-context').RequestContext = {
  userId: 'test-user-1',
  tenantId: 'tenant-1',
  resellerId: null,
  scope: 'institute',
  impersonatorId: null,
  correlationId: 'test',
};

function createMockInvoiceRepo() {
  const create = vi.fn();
  return {
    nextInvoiceNumber: vi.fn(),
    create,
    // No invoice for the period yet, and the insert goes through `create`.
    hasLiveInvoiceForPeriod: vi.fn().mockResolvedValue(false),
    isTestInstitute: vi.fn().mockResolvedValue(false),
    createForPeriod: vi.fn(
      async (
        resellerId: string,
        data: Record<string, unknown>,
      ): Promise<CreateForPeriodResult> => ({
        kind: 'ok',
        invoice: await create(resellerId, data),
      }),
    ),
    findById: vi.fn(),
    updateStatus: vi.fn(),
    findByResellerId: vi.fn(),
  };
}

function createMockEventBus() {
  return { emit: vi.fn() };
}

function createService(
  repo: ReturnType<typeof createMockInvoiceRepo>,
  eventBus: ReturnType<typeof createMockEventBus>,
): InvoiceService {
  const svc = Object.create(InvoiceService.prototype) as InvoiceService;
  Object.assign(svc, { invoiceRepo: repo, eventBus, logger: { warn: vi.fn() } });
  return svc;
}

describe('InvoiceService', () => {
  let service: InvoiceService;
  let repo: ReturnType<typeof createMockInvoiceRepo>;
  let eventBus: ReturnType<typeof createMockEventBus>;

  beforeEach(() => {
    repo = createMockInvoiceRepo();
    eventBus = createMockEventBus();
    service = createService(repo, eventBus);
  });

  describe('generateInvoice', () => {
    const input = {
      tenantId: 'tenant-1',
      subscriptionId: 'sub-1',
      planName: 'Pro',
      planAmountPaise: 100000n,
      periodStart: new Date('2026-01-01'),
      periodEnd: new Date('2026-02-01'),
    };

    it('should refuse a test institute, before taking a number', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.isTestInstitute.mockResolvedValue(true);

        await expect(service.generateInvoice('reseller-1', 'RVQ', input)).rejects.toMatchObject({
          code: 'TEST_INSTITUTE_NOT_BILLED',
        });
        expect(repo.isTestInstitute).toHaveBeenCalledWith('reseller-1', 'tenant-1');
        expect(repo.nextInvoiceNumber).not.toHaveBeenCalled();
        expect(repo.createForPeriod).not.toHaveBeenCalled();
        expect(eventBus.emit).not.toHaveBeenCalled();
      }));

    it('should refuse a period that already has a live invoice, before taking a number', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.hasLiveInvoiceForPeriod.mockResolvedValue(true);

        await expect(service.generateInvoice('reseller-1', 'RVQ', input)).rejects.toMatchObject({
          code: 'INVOICE_PERIOD_ALREADY_BILLED',
        });

        expect(repo.hasLiveInvoiceForPeriod).toHaveBeenCalledWith(
          'reseller-1',
          'sub-1',
          input.periodStart,
        );
        expect(repo.nextInvoiceNumber).not.toHaveBeenCalled();
        expect(repo.createForPeriod).not.toHaveBeenCalled();
        expect(eventBus.emit).not.toHaveBeenCalled();
      }));

    it('should refuse when another request billed the period first, and emit nothing', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.nextInvoiceNumber.mockResolvedValue('RVQ-2026-00009');
        repo.createForPeriod.mockResolvedValue({ kind: 'period_billed' });

        await expect(service.generateInvoice('reseller-1', 'RVQ', input)).rejects.toMatchObject({
          code: 'INVOICE_PERIOD_ALREADY_BILLED',
        });

        expect(eventBus.emit).not.toHaveBeenCalled();
      }));

    it('should generate invoice with 18% GST and correct amounts', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.nextInvoiceNumber.mockResolvedValue('RVQ-2026-00001');
        repo.create.mockImplementation((_rid: string, data: Record<string, unknown>) =>
          Promise.resolve({ id: 'inv-1', ...data }),
        );

        await service.generateInvoice('reseller-1', 'RVQ', {
          tenantId: 'tenant-1',
          subscriptionId: 'sub-1',
          planName: 'Pro',
          planAmountPaise: 100000n,
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-02-01'),
        });

        // Plan amount: 100000 paise = ₹1000
        // GST: 18% of 100000 = 18000 paise
        // Total: 100000 + 18000 = 118000 paise
        expect(repo.create).toHaveBeenCalledWith(
          'reseller-1',
          expect.objectContaining({
            invoiceNumber: 'RVQ-2026-00001',
            subtotalAmount: 100000n,
            taxAmount: 18000n,
            totalAmount: 118000n,
            paidAmount: 0n,
            status: 'SENT',
          }),
        );

        // Check line items
        const createCall = repo.create.mock.calls[0][1];
        expect(createCall.lineItems).toHaveLength(1);
        expect(createCall.lineItems[0]).toEqual(
          expect.objectContaining({
            taxRate: 18,
            sacCode: '998393',
            unitAmountPaise: '100000',
            taxAmountPaise: '18000',
          }),
        );

        // Check tax breakdown
        expect(createCall.taxBreakdown).toEqual({
          gst: { rate: 18, amount: 18000, sacCode: '998393' },
        });
      }));

    it('should include proration credit as negative line item', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.nextInvoiceNumber.mockResolvedValue('RVQ-2026-00002');
        repo.create.mockImplementation((_rid, data) => Promise.resolve({ id: 'inv-2', ...data }));

        await service.generateInvoice('reseller-1', 'RVQ', {
          tenantId: 'tenant-1',
          subscriptionId: 'sub-1',
          planName: 'Pro',
          planAmountPaise: 100000n,
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-02-01'),
          prorationCreditPaise: 30000,
        });

        const createCall = repo.create.mock.calls[0][1];
        expect(createCall.lineItems).toHaveLength(2);

        // Credit line item is negative
        const creditLine = createCall.lineItems[1];
        expect(creditLine.description).toContain('Proration credit');
        expect(Number(creditLine.totalAmountPaise)).toBe(-30000);
        expect(Number(creditLine.taxAmountPaise)).toBe(-5400); // 18% of 30000

        // Total = (100000 + 18000) + (-30000 + -5400) = 82600
        expect(Number(createCall.totalAmount)).toBe(82600);
      }));

    it('should set dueAt to 15 days after issue', () =>
      requestContext.run(TEST_CTX, async () => {
        repo.nextInvoiceNumber.mockResolvedValue('RVQ-2026-00003');
        repo.create.mockImplementation((_rid, data) => Promise.resolve({ id: 'inv-3', ...data }));

        vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));

        await service.generateInvoice('reseller-1', 'RVQ', {
          tenantId: 'tenant-1',
          subscriptionId: 'sub-1',
          planName: 'Pro',
          planAmountPaise: 50000n,
          periodStart: new Date('2026-03-01'),
          periodEnd: new Date('2026-04-01'),
        });

        const createCall = repo.create.mock.calls[0][1];
        const dueAt = new Date(createCall.dueAt);
        const issuedAt = new Date(createCall.issuedAt);
        const daysDiff = Math.round((dueAt.getTime() - issuedAt.getTime()) / 86_400_000);
        expect(daysDiff).toBe(15);

        vi.useRealTimers();
      }));
  });

  describe('markPaid', () => {
    it('should transition to PAID when fully paid', async () => {
      repo.findById.mockResolvedValue({ id: 'inv-1', paidAmount: 50000n, totalAmount: 100000n });
      await service.markPaid('reseller-1', 'inv-1', 50000n);

      expect(repo.updateStatus).toHaveBeenCalledWith(
        'reseller-1',
        'inv-1',
        expect.objectContaining({ status: 'PAID' }),
      );
    });

    it('should transition to PARTIALLY_PAID when not fully paid', async () => {
      repo.findById.mockResolvedValue({ id: 'inv-1', paidAmount: 0n, totalAmount: 100000n });
      await service.markPaid('reseller-1', 'inv-1', 30000n);

      expect(repo.updateStatus).toHaveBeenCalledWith(
        'reseller-1',
        'inv-1',
        expect.objectContaining({ status: 'PARTIALLY_PAID' }),
      );
    });
  });

  describe('markRefunded', () => {
    it('should transition to REFUNDED on full refund', async () => {
      repo.findById.mockResolvedValue({ id: 'inv-1', paidAmount: 100000n });
      await service.markRefunded('reseller-1', 'inv-1', 100000n);

      expect(repo.updateStatus).toHaveBeenCalledWith(
        'reseller-1',
        'inv-1',
        expect.objectContaining({ status: 'REFUNDED', paidAmount: 0n }),
      );
    });

    it('should return the updated invoice', async () => {
      const updated = { id: 'inv-1', status: 'PARTIALLY_PAID', paidAmount: 60000n };
      repo.findById.mockResolvedValue({ id: 'inv-1', paidAmount: 100000n });
      repo.updateStatus.mockResolvedValue(updated);

      const result = await service.markRefunded('reseller-1', 'inv-1', 40000n);

      expect(result).toEqual(updated);
    });

    it('should return null when the invoice does not exist', async () => {
      repo.findById.mockResolvedValue(null);

      const result = await service.markRefunded('reseller-1', 'inv-1', 40000n);

      expect(result).toBeNull();
      expect(repo.updateStatus).not.toHaveBeenCalled();
    });
  });

  describe('markPaymentReversed', () => {
    const NOW = new Date('2026-06-15T10:00:00.000Z');
    const BEFORE_DUE = new Date('2026-06-30T00:00:00.000Z');
    const AFTER_DUE = new Date('2026-06-01T00:00:00.000Z');
    const PAID_AT = new Date('2026-06-10T00:00:00.000Z');

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function invoice(overrides: { paidAmount: bigint; dueAt: Date }) {
      return { id: 'inv-1', totalAmount: 100000n, paidAt: PAID_AT, ...overrides };
    }

    it('should return a fully reversed invoice to SENT before its due date and clear paidAt', async () => {
      repo.findById.mockResolvedValue(invoice({ paidAmount: 100000n, dueAt: BEFORE_DUE }));

      await service.markPaymentReversed('reseller-1', 'inv-1', 100000n);

      expect(repo.updateStatus).toHaveBeenCalledWith('reseller-1', 'inv-1', {
        paidAmount: 0n,
        status: 'SENT',
        paidAt: null,
      });
    });

    it('should return a fully reversed invoice to OVERDUE after its due date', async () => {
      repo.findById.mockResolvedValue(invoice({ paidAmount: 100000n, dueAt: AFTER_DUE }));

      await service.markPaymentReversed('reseller-1', 'inv-1', 100000n);

      expect(repo.updateStatus).toHaveBeenCalledWith('reseller-1', 'inv-1', {
        paidAmount: 0n,
        status: 'OVERDUE',
        paidAt: null,
      });
    });

    it('should mark PARTIALLY_PAID when part of the amount remains paid', async () => {
      repo.findById.mockResolvedValue(invoice({ paidAmount: 100000n, dueAt: BEFORE_DUE }));

      await service.markPaymentReversed('reseller-1', 'inv-1', 40000n);

      expect(repo.updateStatus).toHaveBeenCalledWith('reseller-1', 'inv-1', {
        paidAmount: 60000n,
        status: 'PARTIALLY_PAID',
        paidAt: null,
      });
    });

    it('should stay PAID and keep paidAt when other payments still cover the total', async () => {
      repo.findById.mockResolvedValue(invoice({ paidAmount: 150000n, dueAt: BEFORE_DUE }));

      await service.markPaymentReversed('reseller-1', 'inv-1', 50000n);

      expect(repo.updateStatus).toHaveBeenCalledWith('reseller-1', 'inv-1', {
        paidAmount: 100000n,
        status: 'PAID',
        paidAt: PAID_AT,
      });
    });

    it('should not update anything when the invoice does not exist', async () => {
      repo.findById.mockResolvedValue(null);

      await service.markPaymentReversed('reseller-1', 'inv-1', 100000n);

      expect(repo.updateStatus).not.toHaveBeenCalled();
    });
  });
});
