import type { MockedResponse } from '@apollo/client/testing';
import type { NotificationChannel } from '@roviq/graphql/generated';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { NotificationsPanel } from '../_components/notifications-panel';
import {
  AdminMonitoringSendersDocument,
  type AdminMonitoringSendersQuery,
  AdminNotificationHealthDocument,
  type AdminNotificationHealthQuery,
  AdminUpdateSenderRateDocument,
} from '../_lib/notification-health.graphql.generated';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { adminMonitoring: ids } = testIds;

const CHECKED_AT = '2026-11-24T10:00:00.000Z';
const minutesBefore = (m: number) => new Date(Date.parse(CHECKED_AT) - m * 60 * 1000).toISOString();
const CHANNELS: NotificationChannel[] = ['EMAIL', 'PUSH', 'SMS', 'WHATSAPP'];

function health(options: {
  counts?: Partial<Record<NotificationChannel, [number, number]>>;
  canary?: Partial<Record<NotificationChannel, string>>;
  /** Unset: the run before the latest one of a 15-minute window, 30 minutes ago. */
  expectedSince?: string | null;
}): MockedResponse<AdminNotificationHealthQuery> {
  return {
    request: { query: AdminNotificationHealthDocument },
    result: {
      data: {
        __typename: 'Query',
        adminNotificationHealth: {
          __typename: 'NotificationHealth',
          checkedAt: CHECKED_AT,
          channels: CHANNELS.map((channel) => {
            const [sent, failed] = options.counts?.[channel] ?? [0, 0];
            return {
              __typename: 'NotificationChannelHealth',
              channel,
              sent24h: sent,
              failed24h: failed,
            };
          }),
          canary: CHANNELS.map((channel) => ({
            __typename: 'NotificationCanaryStatus',
            channel,
            lastSuccessAt: options.canary?.[channel] ?? null,
          })),
          canaryExpectedSince:
            options.expectedSince === undefined ? minutesBefore(30) : options.expectedSince,
        },
      },
    },
  };
}

function senders(
  rows: AdminMonitoringSendersQuery['adminMessagingSenders'],
): MockedResponse<AdminMonitoringSendersQuery> {
  return {
    request: { query: AdminMonitoringSendersDocument },
    result: { data: { __typename: 'Query', adminMessagingSenders: rows } },
  };
}

type DeliveryHealth =
  AdminMonitoringSendersQuery['adminMessagingSenders'][number]['deliveryHealth'];
const NO_DELIVERY_PROBLEM: DeliveryHealth = {
  __typename: 'AdminMessagingDeliveryHealth',
  unconfirmedLast24h: 0,
  lastFailureCode: null,
  lastFailureAt: null,
  canaryChecks: [],
};

const PLATFORM_SENDER: AdminMonitoringSendersQuery['adminMessagingSenders'][number] = {
  __typename: 'AdminMessagingSender',
  id: 'sender-platform',
  scope: 'platform',
  tenantId: null,
  displayNumber: '+919800000001',
  providerAccountId: 'acct-1',
  status: 'ACTIVE',
  messagesPerSecond: 10,
  dailyCap: 1000,
  providerDailyLimit: 250,
  qualityRating: 'FLAGGED',
  latestAccountEvent: {
    __typename: 'AdminMessagingAccountEvent',
    field: 'phone_number_quality_update',
    kind: 'FLAGGED',
    alert: 'FLAGGED',
    receivedAt: CHECKED_AT,
  },
  deliveryHealth: NO_DELIVERY_PROBLEM,
};
const BLOCKED_SENDER: AdminMonitoringSendersQuery['adminMessagingSenders'][number] = {
  __typename: 'AdminMessagingSender',
  id: 'sender-institute',
  scope: 'institute',
  tenantId: 'inst-1',
  displayNumber: '+919800000002',
  providerAccountId: null,
  status: 'BLOCKED',
  messagesPerSecond: 1,
  dailyCap: 100,
  providerDailyLimit: null,
  qualityRating: null,
  latestAccountEvent: null,
  deliveryHealth: NO_DELIVERY_PROBLEM,
};

describe('NotificationsPanel', () => {
  it.each([
    ["overnight, after the day's last runs succeeded", minutesBefore(17 * 60)],
    ['when the timetable has no past run', null],
  ])('should not mark a canary late %s', async (_case, expectedSince) => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [
        health({ canary: { WHATSAPP: minutesBefore(16 * 60) }, expectedSince }),
        senders([]),
      ],
    });

    const whatsapp = await screen.findByTestId(ids.notificationsChannel('WHATSAPP'));
    expect(within(whatsapp).getByText(/^Accepted/)).toBeInTheDocument();
    expect(within(whatsapp).queryByText(/^Late/)).not.toBeInTheDocument();
  });

  it('should show the counts per channel and the canary, late when older than the expected run', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [
        health({
          counts: { EMAIL: [1250, 3], WHATSAPP: [40, 0] },
          canary: { EMAIL: minutesBefore(5), WHATSAPP: minutesBefore(45) },
        }),
        senders([PLATFORM_SENDER, BLOCKED_SENDER]),
      ],
    });

    const email = await screen.findByTestId(ids.notificationsChannel('EMAIL'));
    expect(within(email).getByText('Email')).toBeInTheDocument();
    expect(within(email).getByText('1,250')).toBeInTheDocument();
    expect(within(email).getByText('3')).toBeInTheDocument();
    expect(within(email).getByText(/^Accepted/)).toBeInTheDocument();
    const whatsapp = screen.getByTestId(ids.notificationsChannel('WHATSAPP'));
    expect(within(whatsapp).getByText(/^Late: last accepted/)).toBeInTheDocument();
    expect(
      within(screen.getByTestId(ids.notificationsChannel('SMS'))).getByText('Not sent'),
    ).toBeInTheDocument();

    const blocked = await screen.findByTestId(ids.notificationsSender('sender-institute'));
    expect(blocked).toHaveTextContent('+919800000002');
    expect(blocked).toHaveTextContent('Institute');
    expect(blocked).toHaveTextContent('Blocked');
    expect(screen.getByTestId(ids.notificationsSender('sender-platform'))).toHaveTextContent(
      'Active',
    );
    expect(screen.getByTestId(ids.notificationsSenderRate('sender-platform'))).toHaveTextContent(
      '10 messages a second',
    );
    expect(screen.getByTestId(ids.notificationsSenderRate('sender-institute'))).toHaveTextContent(
      '1 message a second',
    );
  });

  it('should show what the provider reports beside our own limit', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [health({}), senders([PLATFORM_SENDER, BLOCKED_SENDER])],
    });

    expect(
      await screen.findByTestId(ids.notificationsSenderLimits('sender-platform')),
    ).toHaveTextContent(
      "Our limit: 1,000 messages in 24 hours · provider's limit: 250, so it sends only that many",
    );
    expect(screen.getByTestId(ids.notificationsSenderQuality('sender-platform'))).toHaveTextContent(
      'Quality: flagged by the provider',
    );
    expect(screen.getByTestId(ids.notificationsSenderEvent('sender-platform'))).toHaveTextContent(
      /^Number flagged: FLAGGED .* ago$/,
    );
    expect(screen.getByTestId(ids.notificationsSenderLimits('sender-institute'))).toHaveTextContent(
      'the provider reported no limit',
    );
    expect(
      screen.queryByTestId(ids.notificationsSenderQuality('sender-institute')),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(ids.notificationsSenderEvent('sender-institute')),
    ).not.toBeInTheDocument();
  });

  it('should show messages the provider never confirmed, the last failure and each delivery check', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [
        health({}),
        senders([
          {
            ...PLATFORM_SENDER,
            deliveryHealth: {
              __typename: 'AdminMessagingDeliveryHealth',
              unconfirmedLast24h: 5,
              lastFailureCode: 'WA_REJECTED_131049',
              lastFailureAt: CHECKED_AT,
              canaryChecks: [
                {
                  __typename: 'AdminMessagingCanaryCheck',
                  category: 'AUTHENTICATION',
                  sentAt: CHECKED_AT,
                  state: 'UNCONFIRMED',
                  failureCode: null,
                },
                {
                  __typename: 'AdminMessagingCanaryCheck',
                  category: 'UTILITY',
                  sentAt: CHECKED_AT,
                  state: 'DELIVERED',
                  failureCode: null,
                },
              ],
            },
          },
          BLOCKED_SENDER,
        ]),
      ],
    });

    expect(
      await screen.findByTestId(ids.notificationsSenderUnconfirmed('sender-platform')),
    ).toHaveTextContent('5 messages not confirmed delivered in 24 hours');
    expect(
      screen.getByTestId(ids.notificationsSenderUnconfirmedHint('sender-platform')),
    ).toHaveTextContent(
      "The provider accepted these messages from this number and never reported them delivered or failed, so the people they were for have most likely not received them. First read the delivery checks beside this line; then check the number's quality, messaging limit, payment method and templates in the provider's console. The count drops by itself as reports arrive or the messages get older than 24 hours.",
    );
    expect(screen.getByTestId(ids.notificationsSenderFailure('sender-platform'))).toHaveTextContent(
      /^Last failure: WA_REJECTED_131049 .* ago$/,
    );
    expect(
      screen.getByTestId(ids.notificationsSenderCheck('sender-platform', 'AUTHENTICATION')),
    ).toHaveTextContent(/^Delivery check, sign-in codes: no report from the provider .* ago$/);
    expect(
      screen.getByTestId(ids.notificationsSenderCheck('sender-platform', 'UTILITY')),
    ).toHaveTextContent(/^Delivery check, alerts: delivered .* ago$/);
    // A sender with nothing wrong shows none of it.
    for (const id of [
      ids.notificationsSenderUnconfirmed('sender-institute'),
      ids.notificationsSenderUnconfirmedHint('sender-institute'),
      ids.notificationsSenderFailure('sender-institute'),
    ]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }
  });

  it("should not warn about a provider's limit above our own, and show an unknown quality as it is", async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [
        health({}),
        senders([
          {
            ...PLATFORM_SENDER,
            providerDailyLimit: 10_000,
            qualityRating: 'SOMETHING',
            latestAccountEvent: null,
          },
        ]),
      ],
      locale: 'hi',
    });

    const limits = await screen.findByTestId(ids.notificationsSenderLimits('sender-platform'));
    expect(limits).toHaveTextContent(/प्रोवाइडर की लिमिट: 10,000$/);
    expect(limits).not.toHaveClass('text-destructive');
    expect(screen.getByTestId(ids.notificationsSenderQuality('sender-platform'))).toHaveTextContent(
      'क्वालिटी: SOMETHING',
    );
  });

  it('should say no sender is registered when the list is empty', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [health({}), senders([])],
    });

    expect(await screen.findByTestId(ids.notificationsSendersEmpty)).toHaveTextContent(
      'No WhatsApp senders are registered.',
    );
    expect(await screen.findAllByText('Not sent')).toHaveLength(4);
  });

  it('should leave the senders out without read MessagingSender', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [health({})],
      abilityRules: [{ action: 'read', subject: 'SystemHealth' }],
    });

    await screen.findByTestId(ids.notificationsChannel('EMAIL'));
    expect(screen.queryByText('WhatsApp senders')).not.toBeInTheDocument();
  });

  it('should show a retry when the health query fails', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [
        {
          request: { query: AdminNotificationHealthDocument },
          result: { errors: [new GraphQLError('denied', { extensions: { code: 'FORBIDDEN' } })] },
        },
        senders([]),
      ],
    });

    expect(await screen.findByTestId(ids.notificationsError)).toBeInTheDocument();
    expect(screen.getByTestId(ids.notificationsRetryBtn)).toBeInTheDocument();
  });

  it('should render in Hindi', async () => {
    renderWithProviders(<NotificationsPanel />, {
      apolloMocks: [health({}), senders([])],
      locale: 'hi',
    });

    expect(await screen.findByText('नोटिफ़िकेशन डिलीवरी')).toBeInTheDocument();
    expect(await screen.findAllByText('नहीं भेजा गया')).toHaveLength(4);
  });

  describe('messages per second', () => {
    const rateMock = (
      messagesPerSecond: number,
      outcome: { errorCode: string } | null = null,
    ): MockedResponse => ({
      request: {
        query: AdminUpdateSenderRateDocument,
        variables: { id: 'sender-platform', messagesPerSecond },
      },
      result:
        outcome === null
          ? {
              data: {
                adminUpdateMessagingSender: {
                  __typename: 'AdminMessagingSender',
                  id: 'sender-platform',
                  messagesPerSecond,
                },
              },
            }
          : { errors: [new GraphQLError('x', { extensions: { code: outcome.errorCode } })] },
    });

    async function openDialog(apolloMocks: MockedResponse[]) {
      const user = userEvent.setup();
      renderWithProviders(<NotificationsPanel />, {
        apolloMocks: [
          health({}),
          senders([PLATFORM_SENDER]),
          ...apolloMocks,
          senders([PLATFORM_SENDER]),
        ],
      });
      await user.click(
        await screen.findByTestId(ids.notificationsSenderRateEdit('sender-platform')),
      );
      const input = await screen.findByTestId(ids.senderRateInput);
      return { user, input };
    }

    it('should hide the change button without update MessagingSender', async () => {
      renderWithProviders(<NotificationsPanel />, {
        apolloMocks: [health({}), senders([PLATFORM_SENDER])],
        abilityRules: [
          { action: 'read', subject: 'SystemHealth' },
          { action: 'read', subject: 'MessagingSender' },
        ],
      });

      expect(
        await screen.findByTestId(ids.notificationsSenderRate('sender-platform')),
      ).toBeVisible();
      expect(
        screen.queryByTestId(ids.notificationsSenderRateEdit('sender-platform')),
      ).not.toBeInTheDocument();
    });

    it('should open with the current rate and save a new one', async () => {
      const { user, input } = await openDialog([rateMock(80)]);

      expect(input).toHaveValue(10);
      await user.clear(input);
      await user.type(input, '80');
      await user.click(screen.getByTestId(ids.senderRateSave));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Messages per second saved'));
      await waitFor(() =>
        expect(screen.queryByTestId(ids.senderRateDialog)).not.toBeInTheDocument(),
      );
    });

    it.each(['0', '1001', '2.5'])('should refuse %s before sending it', async (typed) => {
      const { user, input } = await openDialog([]);

      await user.clear(input);
      await user.type(input, typed);

      expect(await screen.findByText('Enter a whole number from 1 to 1000.')).toBeInTheDocument();
      const save = screen.getByTestId(ids.senderRateSave);
      expect(save).toBeEnabled();
      toast.success.mockClear();
      toast.error.mockClear();

      await user.click(save);

      await waitFor(() => expect(input).toHaveFocus());
      expect(screen.getByText('Enter a whole number from 1 to 1000.')).toBeInTheDocument();
      expect(screen.getByTestId(ids.senderRateDialog)).toBeInTheDocument();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });

    it.each([
      ['VALIDATION_FAILED', 'The rate must be a whole number from 1 to 1000.'],
      ['MESSAGING_SENDER_NOT_FOUND', 'This sender no longer exists. Refresh the page.'],
      ['FORBIDDEN', 'You are not allowed to change senders.'],
      ['INTERNAL_SERVER_ERROR', 'The rate could not be saved. Try again.'],
    ])('should show the copy for %s and keep the dialog open', async (errorCode, copy) => {
      const { user, input } = await openDialog([rateMock(20, { errorCode })]);

      await user.clear(input);
      await user.type(input, '20');
      await user.click(screen.getByTestId(ids.senderRateSave));

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy));
      expect(screen.getByTestId(ids.senderRateDialog)).toBeInTheDocument();
    });
  });
});
