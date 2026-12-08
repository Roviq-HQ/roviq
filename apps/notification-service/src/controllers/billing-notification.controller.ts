import { Controller, Logger } from '@nestjs/common';
import { Ctx, EventPattern, Payload } from '@nestjs/microservices';
import { JetStreamContext } from '@roviq/nats-jetstream';
import { BillingReadRepository } from '../repositories/billing-read.repository.ts';
import type { Recipient, SubscriptionDetails } from '../repositories/types.ts';
import { NotificationDispatcher } from '../services/notification-dispatcher.service.ts';
import {
  instituteAudience,
  PLATFORM_AUDIENCE,
  sourceOf,
} from '../services/recipient-resolver.service.ts';
import type { BillingMessageKind } from '../types/billing-event.type.ts';

interface SubscriptionEventPayload {
  subscriptionId: string;
  instituteId: string;
  /** Only on `suspension_scheduled`: when billing suspends the institute. */
  suspendsAt?: string;
}

interface WebhookEventPayload {
  eventType: string;
  providerEventId: string;
  subscriptionId?: string;
  instituteId?: string;
  provider: string;
}

function subscriptionKind(suffix: string, details: SubscriptionDetails): BillingMessageKind | null {
  switch (suffix) {
    case 'created':
      // Pending only while a checkout still has to be paid for the plan to start.
      return details.isLive ? 'subscription-activated' : 'subscription-pending';
    case 'cancelled':
      return 'subscription-canceled';
    case 'expired':
      return 'subscription-ended';
    case 'suspension_scheduled':
      return 'suspension-scheduled';
    case 'paused':
      return 'subscription-paused';
    case 'resumed':
      return 'subscription-resumed';
    default:
      return null;
  }
}

function webhookKind(eventType: string): BillingMessageKind | null {
  switch (eventType) {
    case 'subscription.activated':
      return 'subscription-activated';
    case 'subscription.charged':
    case 'payment.captured':
      return 'payment-received';
    case 'subscription.halted':
      return 'payment-failed';
    case 'subscription.cancelled':
      return 'subscription-canceled';
    case 'subscription.completed':
      return 'subscription-ended';
    default:
      return null;
  }
}

@Controller()
export class BillingNotificationController {
  private readonly logger = new Logger(BillingNotificationController.name);

  constructor(
    private readonly billingRepo: BillingReadRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  @EventPattern<string>('BILLING.subscription.*', {
    stream: 'BILLING',
    durable: 'notification-billing-subscription',
  })
  async handleSubscriptionEvent(
    @Payload() data: SubscriptionEventPayload,
    @Ctx() ctx: JetStreamContext,
  ): Promise<void> {
    const subject = ctx.getSubject();
    this.logger.log(`Received billing subscription event on subject "${subject}"`);

    if (!data.subscriptionId) return;

    const details = await this.billingRepo.findSubscriptionDetails(data.subscriptionId);
    if (!details) return;

    const kind = subscriptionKind(subject.split('.').pop() ?? '', details);
    if (!kind) return;

    if (kind === 'suspension-scheduled' && !data.suspendsAt) return;

    const admins = await this.billingRepo.findInstituteAdmins(details.instituteId);
    await this.notify(kind, details, admins, null, ctx, data.suspendsAt ?? null);
  }

  @EventPattern<string>('BILLING.webhook.*', {
    stream: 'BILLING',
    durable: 'notification-billing-webhook',
  })
  async handleWebhookEvent(
    @Payload() data: WebhookEventPayload,
    @Ctx() ctx: JetStreamContext,
  ): Promise<void> {
    const subject = ctx.getSubject();
    this.logger.log(`Received billing webhook event on subject "${subject}"`);

    if (!data.subscriptionId || !data.eventType) return;

    const details = await this.billingRepo.findSubscriptionDetails(data.subscriptionId);
    if (!details) return;

    const kind = webhookKind(data.eventType.toLowerCase());
    if (!kind) return;

    const [admins, platformAdminUser] = await Promise.all([
      this.billingRepo.findInstituteAdmins(details.instituteId),
      this.billingRepo.findPlatformAdminUser(),
    ]);
    await this.notify(kind, details, admins, platformAdminUser?.id ?? null, ctx, null);
  }

  private async notify(
    kind: BillingMessageKind,
    details: SubscriptionDetails,
    instituteAdmins: Recipient[],
    platformAdminUserId: string | null,
    ctx: JetStreamContext,
    suspendsAt: string | null,
  ): Promise<void> {
    const params = {
      kind,
      subscriptionId: details.subscriptionId,
      instituteId: details.instituteId,
      instituteName: details.instituteName,
      planName: details.planName,
      planAmount: details.planAmount,
      planCurrency: details.planCurrency,
      suspendsAt,
    };
    const source = sourceOf(ctx);

    if (instituteAdmins.length > 0) {
      await this.dispatcher.dispatch({
        message: { type: 'BILLING_EVENT', params: { ...params, path: '/institute/billing' } },
        audience: instituteAudience(details.instituteId),
        recipients: instituteAdmins,
        recipientsRef: null,
        source,
        inApp: true,
      });
    }
    if (platformAdminUserId) {
      await this.dispatcher.dispatch({
        message: {
          type: 'BILLING_EVENT',
          params: { ...params, path: `/admin/institutes/${details.instituteId}` },
        },
        audience: PLATFORM_AUDIENCE,
        recipients: [{ userId: platformAdminUserId, membershipId: null }],
        recipientsRef: null,
        source,
        // The institute's flow has the event's own key; the platform's needs another.
        dedupeKey: `${source.stream}:${source.sequence}:BILLING_EVENT:platform`,
        inApp: true,
      });
    }
  }
}
