import { act, screen, waitFor } from '@testing-library/react';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnverifiedPayments } from '../upi-verification/use-upi-verification';
import { useResellerBillingRealtime } from '../use-billing-realtime';

const toastMock = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const LIST = 'UnverifiedPayments';

function payment(id: string, utr: string) {
  return {
    __typename: 'PaymentModel' as const,
    id,
    invoiceId: 'inv-1',
    tenantId: 'tenant-1',
    amountPaise: '118000',
    currency: 'INR',
    utrNumber: utr,
    verificationDeadline: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-11-01T00:00:00.000Z',
    invoiceNumber: 'INV-1',
    instituteName: { en: 'Test institute' },
  };
}

const ONE = { unverifiedPayments: [payment('pay-1', 'UTR-ONE')] };
const BOTH = { unverifiedPayments: [payment('pay-1', 'UTR-ONE'), payment('pay-2', 'UTR-TWO')] };

const paymentEvent = {
  __typename: 'BillingPaymentEvent' as const,
  paymentId: 'pay-2',
  invoiceId: 'inv-1',
  tenantId: 'tenant-1',
};
const statusChanged = { resellerPaymentStatusChanged: paymentEvent };

function Harness() {
  useResellerBillingRealtime();
  const { payments } = useUnverifiedPayments();
  return (
    <ul>
      {payments.map((p) => (
        <li key={p.id}>{p.utrNumber}</li>
      ))}
    </ul>
  );
}

async function open() {
  const server = controlledLink();
  const view = renderWithProviders(<Harness />, { apolloLink: server.link });
  await waitFor(() => {
    expect(server.count(LIST)).toBe(1);
    expect(server.count('ResellerPaymentStatusChanged')).toBe(1);
  });
  return { server, view };
}

describe('useResellerBillingRealtime', () => {
  beforeEach(() => {
    toastMock.info.mockClear();
    toastMock.success.mockClear();
  });

  it('should refetch the UPI verification list on a payment status change, without a toast', async () => {
    const { server } = await open();
    act(() => server.answer(LIST, 0, ONE));
    expect(await screen.findByText('UTR-ONE')).toBeInTheDocument();

    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    await waitFor(() => expect(server.count(LIST)).toBe(2));
    act(() => server.answer(LIST, 1, BOTH));

    expect(await screen.findByText('UTR-TWO')).toBeInTheDocument();
    expect(toastMock.info).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it('should refetch after the first load when the event arrives during it', async () => {
    const { server } = await open();

    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    act(() => server.answer(LIST, 0, ONE));

    await waitFor(() => expect(server.count(LIST)).toBe(2));
    act(() => server.answer(LIST, 1, BOTH));
    expect(await screen.findByText('UTR-TWO')).toBeInTheDocument();
  });

  it('should refetch once for several events during one load, and again for one during the refetch', async () => {
    const { server } = await open();

    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    act(() => server.answer(LIST, 0, ONE));
    await waitFor(() => expect(server.count(LIST)).toBe(2));

    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    act(() => server.answer(LIST, 1, ONE));
    await waitFor(() => expect(server.count(LIST)).toBe(3));
    act(() => server.answer(LIST, 2, BOTH));
    expect(await screen.findByText('UTR-TWO')).toBeInTheDocument();
    expect(server.count(LIST)).toBe(3);
  });

  it('should not refetch a list that was left during its first load', async () => {
    const { server, view } = await open();

    act(() => server.deliver('ResellerPaymentStatusChanged', statusChanged));
    view.unmount();
    server.answer(LIST, 0, ONE);

    await new Promise((resolve) => setTimeout(resolve));
    expect(server.count(LIST)).toBe(1);
  });

  it('should toast when an invoice is generated', async () => {
    const { server } = await open();

    act(() =>
      server.deliver('ResellerInvoiceGenerated', {
        resellerInvoiceGenerated: {
          __typename: 'BillingInvoiceEvent',
          invoiceId: 'inv-9',
          tenantId: 'tenant-1',
        },
      }),
    );

    expect(toastMock.info).toHaveBeenCalledWith('New invoice generated');
  });

  it('should toast when a payment is received', async () => {
    const { server } = await open();

    act(() => server.deliver('ResellerPaymentReceived', { resellerPaymentReceived: paymentEvent }));

    expect(toastMock.success).toHaveBeenCalledWith('Payment received');
  });

  it('should not subscribe without the ability to read payments', async () => {
    const server = controlledLink();
    renderWithProviders(<Harness />, { apolloLink: server.link, abilityRules: [] });

    await waitFor(() => expect(server.count(LIST)).toBe(1));
    act(() => server.answer(LIST, 0, ONE));
    expect(await screen.findByText('UTR-ONE')).toBeInTheDocument();
    for (const name of [
      'ResellerInvoiceGenerated',
      'ResellerPaymentReceived',
      'ResellerPaymentStatusChanged',
      'ResellerSubscriptionChanged',
    ]) {
      expect(server.count(name)).toBe(0);
    }
  });
});
