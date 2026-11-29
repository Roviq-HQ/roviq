import { useAuth } from '@roviq/auth';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  type RenderWithProvidersOptions,
  renderWithProviders,
} from '@web/__test-utils__/render-with-providers';
import { GraphQLError } from 'graphql';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResellerTeamMembersDocument } from '../../../team/use-reseller-team.generated';
import { RecordPaymentDialog } from '../record-payment-dialog';
import { RecordManualPaymentDocument } from '../record-payment-dialog.generated';

vi.mock('@roviq/auth', () => ({ useAuth: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Radix Select needs these in jsdom.
if (typeof Element.prototype.hasPointerCapture === 'undefined') {
  Element.prototype.hasPointerCapture = () => false;
}
if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = () => {};
}

const { resellerBillingInvoices: ids } = testIds;

const member = (id: string, username: string) => ({
  __typename: 'ResellerTeamMemberModel' as const,
  id,
  userId: `user-${id}`,
  email: `${username}@team.test`,
  username,
  roleId: 'role-full',
  roleName: { en: 'Admin' },
  isActive: true,
  joinedAt: '2026-03-05T00:00:00.000Z',
  lastActiveAt: null,
  canManage: false,
  profile: null,
});

const teamMockOf = (...members: ReturnType<typeof member>[]) => ({
  request: {
    query: ResellerTeamMembersDocument,
    variables: { filter: { isActive: true, first: 100 } },
  },
  maxUsageCount: 5,
  result: {
    data: {
      resellerListTeamMembers: {
        __typename: 'ResellerTeamMemberConnection' as const,
        totalCount: 2,
        pageInfo: { __typename: 'PageInfo' as const, hasNextPage: false, endCursor: null },
        edges: members.map((node) => ({
          __typename: 'ResellerTeamMemberEdge' as const,
          cursor: node.id,
          node,
        })),
      },
    },
  },
});
const teamMock = teamMockOf(member('m-me', 'priya'), member('m-other', 'arjun'));

const today = new Date().toISOString().split('T')[0];
const cash = { method: 'CASH', amountPaise: '117882', collectionDate: today };
const request = (input: Record<string, unknown>) => ({
  query: RecordManualPaymentDocument,
  variables: {
    invoiceId: 'inv-1',
    input: { receiptNumber: undefined, notes: undefined, ...input },
  },
});
const recorded = (input: Record<string, unknown>) => {
  const result = vi.fn(() => ({
    data: {
      recordManualPayment: { __typename: 'InvoiceModel' as const, id: 'inv-1', status: 'PAID' },
    },
  }));
  return { mock: { request: request(input), result }, result };
};
const refused = (input: Record<string, unknown>, code: string) => ({
  request: request(input),
  result: { errors: [new GraphQLError('raw server text', { extensions: { code } })] },
});

const onOpenChange = vi.fn();
const open = (options: RenderWithProvidersOptions) =>
  renderWithProviders(
    <RecordPaymentDialog
      open
      onOpenChange={onOpenChange}
      invoiceId="inv-1"
      remainingPaise={117882}
    />,
    options,
  );

const choose = async (testId: string, option: string) => {
  await userEvent.click(await screen.findByTestId(testId));
  await userEvent.click(await screen.findByRole('option', { name: option }));
};
const submit = () => userEvent.click(screen.getByTestId(ids.recordPaymentSubmit));

describe('RecordPaymentDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 'user-m-me', username: 'priya' },
    } as ReturnType<typeof useAuth>);
  });

  it('should credit the signed-in member for cash by default', async () => {
    const payment = recorded({ ...cash, collectedById: undefined });
    open({ apolloMocks: [teamMock, payment.mock] });

    expect(await screen.findByTestId(ids.recordPaymentCollectedBy)).toHaveTextContent('priya');
    await submit();

    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.success).toHaveBeenCalledWith('Payment recorded successfully.');
  });

  it('should show the signed-in member when they are not in the loaded list', async () => {
    const payment = recorded({ ...cash, collectedById: undefined });
    open({ apolloMocks: [teamMockOf(member('m-other', 'arjun')), payment.mock] });

    expect(await screen.findByTestId(ids.recordPaymentCollectedBy)).toHaveTextContent('priya');
    await submit();

    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
  });

  it('should list the signed-in member once, first', async () => {
    open({ apolloMocks: [teamMock] });

    await userEvent.click(await screen.findByTestId(ids.recordPaymentCollectedBy));

    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['priya', 'arjun']);
  });

  it('should credit another team member when one is chosen', async () => {
    const payment = recorded({ ...cash, collectedById: 'm-other' });
    open({ apolloMocks: [teamMock, payment.mock] });

    await choose(ids.recordPaymentCollectedBy, 'arjun');
    await submit();

    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
  });

  it('should have no collector and send none for another method', async () => {
    const payment = recorded({ method: 'UPI', amountPaise: '117882' });
    open({ apolloMocks: [teamMock, payment.mock] });

    await screen.findByTestId(ids.recordPaymentCollectedBy);
    await choose(ids.recordPaymentMethod, 'UPI');
    expect(screen.queryByTestId(ids.recordPaymentCollectedBy)).not.toBeInTheDocument();
    await submit();

    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
  });

  it('should name the person recording when they cannot read the team', async () => {
    const payment = recorded({ ...cash, collectedById: undefined });
    open({
      abilityRules: [{ action: 'update', subject: 'Invoice' }],
      apolloMocks: [payment.mock],
    });

    expect(screen.queryByTestId(ids.recordPaymentCollectedBy)).not.toBeInTheDocument();
    expect(screen.getByTestId(ids.recordPaymentCollectedBySelf)).toBeInTheDocument();
    await submit();

    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
  });

  it('should show a refused collector under the field and clear it on a new choice', async () => {
    const payment = recorded({ ...cash, collectedById: undefined });
    open({
      apolloMocks: [
        teamMock,
        refused({ ...cash, collectedById: 'm-other' }, 'COLLECTOR_NOT_FOUND'),
        payment.mock,
      ],
    });

    await choose(ids.recordPaymentCollectedBy, 'arjun');
    await submit();
    const message = /no longer an active member of your team/;
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    await choose(ids.recordPaymentCollectedBy, 'priya');
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    await submit();
    await waitFor(() => expect(payment.result).toHaveBeenCalledTimes(1));
  });

  it('should show any other failure above the submit button, not in a toast', async () => {
    open({
      apolloMocks: [
        teamMock,
        refused({ ...cash, collectedById: undefined }, 'INVOICE_ALREADY_PAID'),
      ],
    });

    await screen.findByTestId(ids.recordPaymentCollectedBy);
    await submit();

    expect(await screen.findByText('Failed to record payment.')).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should ask for an amount above zero', async () => {
    open({ apolloMocks: [teamMock] });

    await userEvent.clear(screen.getByTestId(ids.recordPaymentAmount));
    await submit();

    expect(await screen.findByText('Enter an amount above ₹0.')).toBeInTheDocument();
  });
});
