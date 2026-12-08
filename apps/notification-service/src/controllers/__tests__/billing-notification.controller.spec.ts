import type { JetStreamContext } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BillingReadRepository } from '../../repositories/billing-read.repository.ts';
import type { NotificationDispatcher } from '../../services/notification-dispatcher.service.ts';
import { BillingNotificationController } from '../billing-notification.controller.ts';

const DETAILS = {
  subscriptionId: 'subscription-1',
  instituteId: 'institute-1',
  instituteName: 'Saraswati Vidya Mandir',
  planName: 'Standard',
  planAmount: 99900,
  planCurrency: 'INR',
};
const SUBSCRIPTION = { ...DETAILS, isLive: true };
const ADMINS = [
  { userId: 'user-1', membershipId: 'membership-1' },
  { userId: 'user-2', membershipId: 'membership-2' },
];

function ctxOf(subject: string) {
  return createMock<JetStreamContext>({
    getSubject: () => subject,
    getStream: () => 'BILLING',
    getSequence: () => ({ stream: 7, consumer: 7 }) as never,
  });
}

describe('BillingNotificationController', () => {
  let repo: ReturnType<typeof createMock<BillingReadRepository>>;
  let dispatcher: ReturnType<typeof createMock<NotificationDispatcher>>;
  let controller: BillingNotificationController;

  beforeEach(() => {
    repo = createMock<BillingReadRepository>();
    dispatcher = createMock<NotificationDispatcher>();
    repo.findSubscriptionDetails.mockResolvedValue(SUBSCRIPTION);
    repo.findInstituteAdmins.mockResolvedValue(ADMINS);
    controller = new BillingNotificationController(repo, dispatcher);
  });

  it('should tell every admin of the institute that its subscription was cancelled', async () => {
    await controller.handleSubscriptionEvent(
      { subscriptionId: 'subscription-1', instituteId: 'institute-1' },
      ctxOf('BILLING.subscription.cancelled'),
    );

    expect(repo.findInstituteAdmins).toHaveBeenCalledWith('institute-1');
    expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    expect(dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        recipients: ADMINS,
        audience: expect.objectContaining({ tenantId: 'institute-1' }),
        message: {
          type: 'BILLING_EVENT',
          params: {
            kind: 'subscription-canceled',
            ...DETAILS,
            suspendsAt: null,
            path: '/institute/billing',
          },
        },
      }),
    );
  });

  it.each([
    [true, 'subscription-activated'],
    [false, 'subscription-pending'],
  ] as const)(
    'should announce a new subscription by whether it is live (%s)',
    async (isLive, kind) => {
      repo.findSubscriptionDetails.mockResolvedValue({ ...DETAILS, isLive });

      await controller.handleSubscriptionEvent(
        { subscriptionId: 'subscription-1', instituteId: 'institute-1' },
        ctxOf('BILLING.subscription.created'),
      );

      expect(dispatcher.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.objectContaining({ params: expect.objectContaining({ kind }) }),
        }),
      );
    },
  );

  it('should warn the admins of the day billing will suspend the institute', async () => {
    await controller.handleSubscriptionEvent(
      {
        subscriptionId: 'subscription-1',
        instituteId: 'institute-1',
        suspendsAt: '2026-12-14T06:30:00.000Z',
      },
      ctxOf('BILLING.subscription.suspension_scheduled'),
    );

    expect(dispatcher.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        recipients: ADMINS,
        message: expect.objectContaining({
          params: expect.objectContaining({
            kind: 'suspension-scheduled',
            suspendsAt: '2026-12-14T06:30:00.000Z',
          }),
        }),
      }),
    );
  });

  it('should send nothing for a warning without its date', async () => {
    await controller.handleSubscriptionEvent(
      { subscriptionId: 'subscription-1', instituteId: 'institute-1' },
      ctxOf('BILLING.subscription.suspension_scheduled'),
    );

    expect(dispatcher.dispatch).not.toHaveBeenCalled();
  });

  it.each(['status_changed', 'plan_changed', 'activated'])(
    'should send nothing for the %s event',
    async (suffix) => {
      await controller.handleSubscriptionEvent(
        { subscriptionId: 'subscription-1', instituteId: 'institute-1' },
        ctxOf(`BILLING.subscription.${suffix}`),
      );

      expect(dispatcher.dispatch).not.toHaveBeenCalled();
    },
  );

  it('should send nothing when the institute has no active admin', async () => {
    repo.findInstituteAdmins.mockResolvedValue([]);

    await controller.handleSubscriptionEvent(
      { subscriptionId: 'subscription-1', instituteId: 'institute-1' },
      ctxOf('BILLING.subscription.paused'),
    );

    expect(dispatcher.dispatch).not.toHaveBeenCalled();
  });
});
