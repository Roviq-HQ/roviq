import { InMemoryCache } from '@apollo/client/cache';
import type { MockedResponse } from '@apollo/client/testing';
import { Button } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { NotificationsPanel } from '../_components/notifications-panel';
import { RegisterSenderDialog } from '../_components/register-sender-dialog';
import {
  AdminFindMessagingSenderNumbersDocument,
  type AdminFindMessagingSenderNumbersMutation,
  AdminMonitoringSendersDocument,
  AdminNotificationHealthDocument,
  AdminRegisterMessagingSenderDocument,
} from '../_lib/notification-health.graphql.generated';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { adminMonitoring: ids } = testIds;

const TOKEN = 'EAAG-secret-token-677';
const ACCOUNT = '102030405060';
const NUMBER_ID = '700000000000111';

type Candidate = AdminFindMessagingSenderNumbersMutation['adminFindMessagingSenderNumbers'][number];
const candidate = (over: Partial<Candidate>): Candidate => ({
  __typename: 'AdminMessagingSenderCandidate',
  providerAccountId: ACCOUNT,
  accountName: 'Campilot Alerts',
  providerNumberId: '111',
  displayNumber: '+919800000011',
  verifiedName: 'Campilot',
  alreadyRegistered: false,
  ...over,
});
const OPEN = candidate({});
const TAKEN = candidate({
  providerNumberId: '222',
  displayNumber: '+919800000022',
  verifiedName: 'Campilot Old',
  alreadyRegistered: true,
});

const failure = (code: string, extensions: Record<string, string> = {}) => ({
  errors: [new GraphQLError('refused', { extensions: { code, ...extensions } })],
});

function find(
  outcome: Candidate[] | ReturnType<typeof failure>,
  lookup: { providerAccountId: string } | { providerNumberId: string } | null = null,
): MockedResponse {
  return {
    request: {
      query: AdminFindMessagingSenderNumbersDocument,
      variables: { input: { accessToken: TOKEN, ...lookup } },
    },
    result: Array.isArray(outcome)
      ? { data: { __typename: 'Mutation', adminFindMessagingSenderNumbers: outcome } }
      : outcome,
  };
}

function register(
  outcome: ReturnType<typeof failure> | null = null,
  instituteDailyCap: number | null = 50,
  dailyCap: number | null = null,
): MockedResponse {
  return {
    request: {
      query: AdminRegisterMessagingSenderDocument,
      variables: {
        input: {
          providerNumberId: OPEN.providerNumberId,
          providerAccountId: ACCOUNT,
          displayNumber: OPEN.displayNumber,
          accessToken: TOKEN,
          dailyCap,
          instituteDailyCap,
        },
      },
    },
    result:
      outcome ??
      ({
        data: {
          __typename: 'Mutation',
          adminRegisterMessagingSender: {
            __typename: 'AdminMessagingSender',
            id: 'sender-new',
            displayNumber: OPEN.displayNumber,
          },
        },
      } as const),
  };
}

const sendersRefetch: MockedResponse = {
  request: { query: AdminMonitoringSendersDocument },
  result: { data: { __typename: 'Query', adminMessagingSenders: [] } },
};

/** Opens and closes the dialog the way the senders list does. */
function Harness({ onClose = () => undefined }: { onClose?: () => void }) {
  const [open, setOpen] = React.useState(true);
  return open ? (
    <RegisterSenderDialog
      onClose={() => {
        setOpen(false);
        onClose();
      }}
    />
  ) : (
    <Button type="button" onClick={() => setOpen(true)}>
      reopen
    </Button>
  );
}

async function findNumbers(token = TOKEN) {
  await userEvent.type(screen.getByTestId(ids.registerSenderToken), token);
  await userEvent.click(screen.getByTestId(ids.registerSenderFind));
}

async function chooseAndContinue() {
  await screen.findByTestId(ids.registerSenderNumbers);
  await userEvent.click(screen.getByTestId(ids.registerSenderContinue));
  await screen.findByTestId(ids.registerSenderDailyCap);
}

function submitAlert() {
  return screen.findByRole('alert');
}

afterEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
});

describe('RegisterSenderDialog', () => {
  it('should find the numbers, register the chosen one and keep the token out of the cache', async () => {
    const cache = new InMemoryCache();
    const onClose = vi.fn();
    renderWithProviders(<Harness onClose={onClose} />, {
      apolloMocks: [find([OPEN, TAKEN]), register(), sendersRefetch],
      apolloCache: cache,
    });

    const token = screen.getByTestId(ids.registerSenderToken);
    expect(token).toHaveAttribute('type', 'password');
    expect(token).toHaveAttribute('autocomplete', 'off');
    await findNumbers();

    const numbers = await screen.findByTestId(ids.registerSenderNumbers);
    expect(numbers).toHaveTextContent('+919800000011');
    expect(numbers).toHaveTextContent('Account: Campilot Alerts');
    expect(within(numbers).getByText('Already registered')).toBeInTheDocument();
    expect(screen.getByTestId(ids.registerSenderNumber('222'))).toBeDisabled();
    expect(screen.getByTestId(ids.registerSenderNumber('111'))).toBeChecked();

    await userEvent.click(screen.getByTestId(ids.registerSenderContinue));
    // Left empty: the server takes the provider's limit for the number.
    expect(await screen.findByTestId(ids.registerSenderDailyCap)).toHaveValue(null);
    await userEvent.type(screen.getByTestId(ids.registerSenderInstituteCap), '50');
    await userEvent.click(screen.getByTestId(ids.registerSenderSubmit));

    await vi.waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "+919800000011 is registered as the platform's sender.",
      ),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(cache.extract())).not.toContain(TOKEN);
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN);
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('should refuse to continue until a number is chosen', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [
        find([OPEN, candidate({ providerNumberId: '333', displayNumber: '+919800000033' })]),
      ],
    });

    await findNumbers();
    await screen.findByTestId(ids.registerSenderNumbers);
    await userEvent.click(screen.getByTestId(ids.registerSenderContinue));

    expect(await screen.findByText('Choose a number to register.')).toBeInTheDocument();
    expect(screen.queryByTestId(ids.registerSenderDailyCap)).not.toBeInTheDocument();
  });

  it('should ask for the phone number id when the provider does not say, then find with it', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [
        find(failure('MESSAGING_ACCOUNT_ID_NEEDED')),
        find([OPEN], { providerNumberId: NUMBER_ID }),
      ],
    });

    await findNumbers();

    expect(await submitAlert()).toHaveTextContent('Enter the phone number id');
    const numberId = screen.getByTestId(ids.registerSenderNumberId);
    expect(screen.queryByTestId(ids.registerSenderAccountId)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Phone number id/ })).toBeInTheDocument();

    await userEvent.click(screen.getByTestId(ids.registerSenderFind));
    expect(await screen.findByText('Enter the phone number id: digits only.')).toBeInTheDocument();

    await userEvent.type(numberId, NUMBER_ID);
    await userEvent.click(screen.getByTestId(ids.registerSenderFind));
    expect(await screen.findByTestId(ids.registerSenderNumbers)).toHaveTextContent('+919800000011');
  });

  it('should take the account id instead when asked to, then find with it', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [
        find(failure('MESSAGING_ACCOUNT_ID_NEEDED')),
        find([OPEN], { providerAccountId: ACCOUNT }),
      ],
    });

    await findNumbers();
    await userEvent.click(await screen.findByTestId(ids.registerSenderLookupSwitch));

    expect(screen.queryByTestId(ids.registerSenderNumberId)).not.toBeInTheDocument();
    const accountId = screen.getByTestId(ids.registerSenderAccountId);
    expect(screen.getByTestId(ids.registerSenderLookupSwitch)).toHaveTextContent(
      'Use the phone number id instead',
    );

    await userEvent.click(screen.getByTestId(ids.registerSenderFind));
    expect(await screen.findByText('Enter the account id: digits only.')).toBeInTheDocument();

    await userEvent.type(accountId, ACCOUNT);
    await userEvent.click(screen.getByTestId(ids.registerSenderFind));
    expect(await screen.findByTestId(ids.registerSenderNumbers)).toHaveTextContent('+919800000011');
  });

  it('should show a wrong phone number id under the phone number id field', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [
        find(failure('MESSAGING_ACCOUNT_ID_NEEDED')),
        find(failure('MESSAGING_NUMBER_NOT_FOUND'), { providerNumberId: '999' }),
      ],
    });

    await findNumbers();
    await userEvent.type(await screen.findByTestId(ids.registerSenderNumberId), '999');
    await userEvent.click(screen.getByTestId(ids.registerSenderFind));

    expect(
      await screen.findByText(/999 is not a WhatsApp number this token can use/),
    ).toBeInTheDocument();
    expect(screen.getByTestId(ids.registerSenderNumberId)).toHaveAttribute('aria-invalid', 'true');
  });

  it('should show a refused token under the token field', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [find(failure('MESSAGING_TOKEN_INVALID'))],
    });

    await findNumbers();

    const token = screen.getByTestId(ids.registerSenderToken);
    await vi.waitFor(() => expect(token).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText(/The provider does not accept this access token/)).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should show a wrong account id under the account id field', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [
        find(failure('MESSAGING_ACCOUNT_ID_NEEDED')),
        find(failure('MESSAGING_ACCOUNT_NOT_FOUND'), { providerAccountId: '999' }),
      ],
    });

    await findNumbers();
    await userEvent.click(await screen.findByTestId(ids.registerSenderLookupSwitch));
    await userEvent.type(screen.getByTestId(ids.registerSenderAccountId), '999');
    await userEvent.click(screen.getByTestId(ids.registerSenderFind));

    expect(
      await screen.findByText(/Account 999 is not a WhatsApp Business account this token can use/),
    ).toBeInTheDocument();
    expect(screen.getByTestId(ids.registerSenderAccountId)).toHaveAttribute('aria-invalid', 'true');
  });

  it.each([
    [
      'MESSAGING_TOKEN_MISSING_PERMISSION',
      { missingPermission: 'whatsapp_business_management' },
      'This access token lacks the whatsapp_business_management permission',
    ],
    [
      'MESSAGING_TOKEN_MISSING_PERMISSION',
      {},
      'lacks the whatsapp_business_messaging or whatsapp_business_management permission',
    ],
    [
      'MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES',
      {},
      "This access token may not manage the account's templates",
    ],
    ['MESSAGING_PROVIDER_UNREACHABLE', {}, 'The WhatsApp provider did not answer'],
    ['TOO_MANY_REQUESTS', {}, 'Too many tries in one minute'],
    ['FORBIDDEN', {}, 'You may not register WhatsApp senders'],
    ['SOMETHING_NEW', {}, 'The request failed'],
  ])('should show %s from Find numbers above the button', async (code, extensions, copy) => {
    renderWithProviders(<Harness />, { apolloMocks: [find(failure(code, extensions))] });

    await findNumbers();

    expect(await submitAlert()).toHaveTextContent(copy);
    expect(screen.getByTestId(ids.registerSenderFind)).toBeEnabled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should say when the accounts have no numbers', async () => {
    renderWithProviders(<Harness />, { apolloMocks: [find([])] });

    await findNumbers();

    expect(await submitAlert()).toHaveTextContent("This token's accounts have no phone numbers");
  });

  it.each([
    ['MESSAGING_NUMBER_NOT_IN_ACCOUNT', '+919800000011 does not belong to the chosen account'],
    ['MESSAGING_SENDER_EXISTS', '+919800000011 or a platform sender is already registered'],
    ['MESSAGING_TOKEN_INVALID', 'The provider does not accept this access token'],
    ['VALIDATION_FAILED', 'Some values were refused'],
  ])('should show %s from Register above the button', async (code, copy) => {
    const onClose = vi.fn();
    renderWithProviders(<Harness onClose={onClose} />, {
      apolloMocks: [find([OPEN]), register(failure(code), null)],
    });

    await findNumbers();
    await chooseAndContinue();
    await userEvent.click(screen.getByTestId(ids.registerSenderSubmit));

    expect(await submitAlert()).toHaveTextContent(copy);
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should send the daily limit that was typed', async () => {
    renderWithProviders(<Harness />, {
      apolloMocks: [find([OPEN]), register(null, null, 1000), sendersRefetch],
    });

    await findNumbers();
    await chooseAndContinue();
    await userEvent.type(screen.getByTestId(ids.registerSenderDailyCap), '1000');
    await userEvent.click(screen.getByTestId(ids.registerSenderSubmit));

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  });

  it('should refuse a daily limit below 1', async () => {
    renderWithProviders(<Harness />, { apolloMocks: [find([OPEN])] });

    await findNumbers();
    await chooseAndContinue();
    await userEvent.clear(screen.getByTestId(ids.registerSenderDailyCap));
    await userEvent.type(screen.getByTestId(ids.registerSenderDailyCap), '0');
    await userEvent.click(screen.getByTestId(ids.registerSenderSubmit));

    expect(await screen.findByText('Enter a whole number of at least 1.')).toBeInTheDocument();
  });

  it('should clear the token when the form closes', async () => {
    renderWithProviders(<Harness />);

    await userEvent.type(screen.getByTestId(ids.registerSenderToken), TOKEN);
    await userEvent.click(screen.getByTestId(ids.registerSenderCancel));
    await userEvent.click(await screen.findByRole('button', { name: 'reopen' }));

    expect(await screen.findByTestId(ids.registerSenderToken)).toHaveValue('');
  });

  it('should clear the token when the form is closed with Escape on a later step', async () => {
    renderWithProviders(<Harness />, { apolloMocks: [find([OPEN])] });

    await findNumbers();
    await screen.findByTestId(ids.registerSenderNumbers);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(await screen.findByRole('button', { name: 'reopen' }));

    expect(await screen.findByTestId(ids.registerSenderToken)).toHaveValue('');
  });

  it('should render in Hindi', () => {
    renderWithProviders(<Harness />, { locale: 'hi' });

    expect(screen.getByText('WhatsApp सेंडर रजिस्टर करें')).toBeInTheDocument();
    expect(screen.getByTestId(ids.registerSenderFind)).toHaveTextContent('नंबर ढूँढें');
  });
});

describe('Register a sender action', () => {
  const panelMocks: MockedResponse[] = [
    {
      request: { query: AdminNotificationHealthDocument },
      result: failure('FORBIDDEN'),
    },
    sendersRefetch,
  ];

  it('should be offered with create MessagingSender', async () => {
    renderWithProviders(<NotificationsPanel />, { apolloMocks: panelMocks });

    await userEvent.click(await screen.findByTestId(ids.registerSenderOpen));

    expect(await screen.findByTestId(ids.registerSenderDialog)).toBeInTheDocument();
  });

  it('should be hidden without create MessagingSender', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: panelMocks,
      abilityRules: [
        { action: 'read', subject: 'SystemHealth' },
        { action: 'read', subject: 'MessagingSender' },
      ],
    });

    await screen.findByTestId(ids.notificationsSendersEmpty);
    expect(screen.queryByTestId(ids.registerSenderOpen)).not.toBeInTheDocument();
  });
});
