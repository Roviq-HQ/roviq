import { act, screen, waitFor } from '@testing-library/react';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useInstituteBillingRealtime, useUnpaidInvoiceCount } from '../use-billing-realtime';

const toastMock = vi.hoisted(() => ({ info: vi.fn() }));
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), prefetch: vi.fn() }),
}));

const UNPAID = 'MyUnpaidInvoices';

const invoices = (...rows: [id: string, status: 'SENT' | 'PAID' | 'OVERDUE'][]) => ({
  myInvoices: rows.map(([id, status]) => ({ __typename: 'InvoiceModel' as const, id, status })),
});
const invoiceGenerated = {
  myInvoiceGenerated: {
    __typename: 'BillingInvoiceEvent' as const,
    invoiceId: 'inv-2',
    tenantId: 'tenant-1',
  },
};
const paymentChanged = {
  myPaymentStatusChanged: {
    __typename: 'BillingPaymentEvent' as const,
    paymentId: 'pay-1',
    invoiceId: 'inv-1',
    tenantId: 'tenant-1',
  },
};

function Harness() {
  useInstituteBillingRealtime();
  const unpaid = useUnpaidInvoiceCount(true);
  return <p>{`unpaid:${unpaid}`}</p>;
}

async function open() {
  const server = controlledLink();
  renderWithProviders(<Harness />, { apolloLink: server.link });
  await waitFor(() => {
    expect(server.count(UNPAID)).toBe(1);
    expect(server.count('MyInvoiceGenerated')).toBe(1);
    expect(server.count('MyPaymentStatusChanged')).toBe(1);
  });
  return server;
}

describe('useInstituteBillingRealtime', () => {
  beforeEach(() => {
    toastMock.info.mockClear();
    nav.push.mockClear();
  });

  it('should toast with an action that opens the invoice and refresh the unpaid count', async () => {
    const server = await open();
    act(() => server.answer(UNPAID, 0, invoices(['inv-1', 'SENT'], ['inv-0', 'PAID'])));
    expect(await screen.findByText('unpaid:1')).toBeInTheDocument();

    act(() => server.deliver('MyInvoiceGenerated', invoiceGenerated));
    await waitFor(() => expect(server.count(UNPAID)).toBe(2));
    act(() => server.answer(UNPAID, 1, invoices(['inv-1', 'SENT'], ['inv-2', 'OVERDUE'])));

    expect(await screen.findByText('unpaid:2')).toBeInTheDocument();
    expect(toastMock.info).toHaveBeenCalledTimes(1);
    const [title, options] = toastMock.info.mock.calls[0];
    expect(title).toBe('New invoice');
    options.action.onClick();
    expect(nav.push).toHaveBeenCalledWith('/billing/invoices/inv-2');
  });

  it('should refresh the unpaid count when a payment changes state', async () => {
    const server = await open();
    act(() => server.answer(UNPAID, 0, invoices(['inv-1', 'SENT'])));
    expect(await screen.findByText('unpaid:1')).toBeInTheDocument();

    act(() => server.deliver('MyPaymentStatusChanged', paymentChanged));
    await waitFor(() => expect(server.count(UNPAID)).toBe(2));
    act(() => server.answer(UNPAID, 1, invoices(['inv-1', 'PAID'])));

    expect(await screen.findByText('unpaid:0')).toBeInTheDocument();
    expect(toastMock.info).not.toHaveBeenCalled();
  });

  it('should refresh the unpaid count after the first load when the event arrives during it', async () => {
    const server = await open();

    act(() => server.deliver('MyInvoiceGenerated', invoiceGenerated));
    act(() => server.answer(UNPAID, 0, invoices(['inv-1', 'SENT'])));

    await waitFor(() => expect(server.count(UNPAID)).toBe(2));
    act(() => server.answer(UNPAID, 1, invoices(['inv-1', 'SENT'], ['inv-2', 'OVERDUE'])));
    expect(await screen.findByText('unpaid:2')).toBeInTheDocument();
  });
});
