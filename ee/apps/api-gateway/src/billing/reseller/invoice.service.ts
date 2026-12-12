import { Injectable } from '@nestjs/common';
import type { InvoiceLineItem } from '@roviq/ee-database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { billingError, testInstituteNotBilled } from '../billing.errors.ts';
import { InvoiceRepository } from '../repositories/invoice.repository.ts';
import { GST_RATE, GST_SAC_CODE, INVOICE_DUE_DAYS } from '../workflows/billing.constants.ts';

function periodAlreadyBilled(): never {
  billingError(
    'INVOICE_PERIOD_ALREADY_BILLED',
    'This subscription already has an invoice for this billing period',
  );
}

@Injectable()
export class InvoiceService {
  constructor(
    private readonly invoiceRepo: InvoiceRepository,
    private readonly eventBus: EventBusService,
  ) {}

  /**
   * Generate an invoice for a subscription period.
   * Builds line items from plan, adds 18% GST, sets due date.
   */
  async generateInvoice(
    resellerId: string,
    resellerCode: string,
    input: {
      tenantId: string;
      subscriptionId: string;
      planName: string;
      planAmountPaise: bigint;
      periodStart: Date;
      periodEnd: Date;
      prorationCreditPaise?: number;
    },
  ) {
    const { userId } = getRequestContext();
    const now = new Date();

    // Refused before a number is taken from the reseller's sequence.
    if (await this.invoiceRepo.isTestInstitute(resellerId, input.tenantId))
      testInstituteNotBilled();
    if (
      await this.invoiceRepo.hasLiveInvoiceForPeriod(
        resellerId,
        input.subscriptionId,
        input.periodStart,
      )
    ) {
      periodAlreadyBilled();
    }

    // Build line items
    const lineItems: InvoiceLineItem[] = [];
    const planAmount = Number(input.planAmountPaise);

    // Plan subscription line item
    const taxOnPlan = Math.round((planAmount * GST_RATE) / 100);
    lineItems.push({
      description: `Subscription: ${input.planName}`,
      quantity: 1,
      unitAmountPaise: String(planAmount),
      totalAmountPaise: String(planAmount),
      taxRate: GST_RATE,
      taxAmountPaise: String(taxOnPlan),
      sacCode: GST_SAC_CODE,
    });

    // Proration credit (negative line item from plan change)
    if (input.prorationCreditPaise && input.prorationCreditPaise > 0) {
      const creditTax = Math.round((input.prorationCreditPaise * GST_RATE) / 100);
      lineItems.push({
        description: 'Proration credit (plan change)',
        quantity: 1,
        unitAmountPaise: String(-input.prorationCreditPaise),
        totalAmountPaise: String(-input.prorationCreditPaise),
        taxRate: GST_RATE,
        taxAmountPaise: String(-creditTax),
        sacCode: GST_SAC_CODE,
      });
    }

    // Calculate totals
    const subtotal = lineItems.reduce((sum, li) => sum + Number(li.totalAmountPaise), 0);
    const tax = lineItems.reduce((sum, li) => sum + Number(li.taxAmountPaise), 0);
    const total = subtotal + tax;

    // Generate invoice number
    const invoiceNumber = await this.invoiceRepo.nextInvoiceNumber(resellerId, resellerCode);

    const dueAt = new Date(now.getTime() + INVOICE_DUE_DAYS * 86_400_000);

    const created = await this.invoiceRepo.createForPeriod(resellerId, {
      tenantId: input.tenantId,
      subscriptionId: input.subscriptionId,
      resellerId,
      invoiceNumber,
      status: 'SENT',
      subtotalAmount: BigInt(Math.max(0, subtotal)),
      taxAmount: BigInt(Math.max(0, tax)),
      totalAmount: BigInt(Math.max(0, total)),
      paidAmount: 0n,
      currency: 'INR',
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      issuedAt: now,
      dueAt,
      lineItems,
      taxBreakdown: { gst: { rate: GST_RATE, amount: tax, sacCode: GST_SAC_CODE } },
      createdBy: userId,
      updatedBy: userId,
    });
    // The unique index is what holds when two requests bill the same period at once.
    if (created.kind === 'period_billed') periodAlreadyBilled();
    const invoice = created.invoice;

    this.eventBus.emit(EVENT_PATTERNS.BILLING.invoice.generated, {
      invoiceId: invoice.id,
      tenantId: input.tenantId,
      resellerId,
      totalAmount: total,
    });

    return invoice;
  }

  async getInvoice(resellerId: string, id: string) {
    const invoice = await this.invoiceRepo.findById(resellerId, id);
    if (!invoice) billingError('INVOICE_NOT_FOUND', 'Invoice not found');
    return invoice;
  }

  async listInvoices(
    resellerId: string,
    params: {
      tenantId?: string;
      status?: string;
      from?: Date;
      to?: Date;
      first: number;
      after?: string;
    },
  ) {
    return this.invoiceRepo.findByResellerId(resellerId, params);
  }

  /**
   * Mark invoice as paid (called after payment succeeds).
   * Returns the updated invoice row, or `null` if the invoice does not exist.
   */
  async markPaid(resellerId: string, invoiceId: string, paidAmountPaise: bigint) {
    const invoice = await this.invoiceRepo.findById(resellerId, invoiceId);
    if (!invoice) return null;

    const newPaidAmount = Number(invoice.paidAmount) + Number(paidAmountPaise);
    const totalAmount = Number(invoice.totalAmount);
    const isPaid = newPaidAmount >= totalAmount;

    const updated = await this.invoiceRepo.updateStatus(resellerId, invoiceId, {
      paidAmount: BigInt(newPaidAmount),
      status: isPaid ? 'PAID' : 'PARTIALLY_PAID',
      paidAt: isPaid ? new Date() : invoice.paidAt,
    });

    // Emit invoice.paid when fully paid — drives subscription reactivation (ROV-127)
    if (isPaid) {
      this.eventBus.emit(EVENT_PATTERNS.BILLING.invoice.paid, {
        invoiceId,
        tenantId: invoice.tenantId,
        subscriptionId: invoice.subscriptionId,
        totalAmount: String(invoice.totalAmount),
      });
    }

    return updated;
  }

  /** Take back a payment that never arrived (rejected UPI proof): the invoice is owed again. */
  async markPaymentReversed(resellerId: string, invoiceId: string, amountPaise: bigint) {
    const invoice = await this.invoiceRepo.findById(resellerId, invoiceId);
    if (!invoice) return;

    const paid = Number(invoice.paidAmount) - Number(amountPaise);
    const newPaidAmount = Math.max(0, paid);
    const isPaid = newPaidAmount >= Number(invoice.totalAmount);
    const unpaidStatus = invoice.dueAt.getTime() < Date.now() ? 'OVERDUE' : 'SENT';

    await this.invoiceRepo.updateStatus(resellerId, invoiceId, {
      paidAmount: BigInt(newPaidAmount),
      status: isPaid ? 'PAID' : newPaidAmount > 0 ? 'PARTIALLY_PAID' : unpaidStatus,
      paidAt: isPaid ? invoice.paidAt : null,
    });
  }

  /** Update invoice for refund */
  async markRefunded(resellerId: string, invoiceId: string, refundAmountPaise: bigint) {
    const invoice = await this.invoiceRepo.findById(resellerId, invoiceId);
    if (!invoice) return null;

    const newPaidAmount = Math.max(0, Number(invoice.paidAmount) - Number(refundAmountPaise));
    const isFullRefund = newPaidAmount === 0;

    return this.invoiceRepo.updateStatus(resellerId, invoiceId, {
      paidAmount: BigInt(newPaidAmount),
      status: isFullRefund ? 'REFUNDED' : 'PARTIALLY_PAID',
    });
  }
}
