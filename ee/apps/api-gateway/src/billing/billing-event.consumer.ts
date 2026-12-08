import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { toSubscriptionKey } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { pubSub } from '@roviq/pubsub';
import { SubscriptionLapseService } from './lapse/subscription-lapse.service.ts';

const INVOICE_PAID = EVENT_PATTERNS.BILLING.invoice.paid;
// Every subscription event (created, activated, resumed …) is also published under this one.
const SUBSCRIPTION_CHANGED = EVENT_PATTERNS.BILLING.subscription.status_changed;

/** The event bus publishes each payload under its GraphQL subscription field name. */
type Wrapped = Record<string, { tenantId?: unknown; subscriptionId?: unknown } | undefined>;

/**
 * In-process consumer that lets billing lift a suspension it set, when an invoice is paid or a
 * subscription starts covering the institute again. Suspending is the daily lapse workflow's.
 */
@Injectable()
export class BillingEventConsumer implements OnModuleInit {
  private readonly logger = new Logger(BillingEventConsumer.name);

  constructor(private readonly lapse: SubscriptionLapseService) {}

  onModuleInit() {
    const paidKey = toSubscriptionKey(INVOICE_PAID);
    void pubSub.subscribe(INVOICE_PAID, (message: Wrapped) => {
      const data = message[paidKey];
      const tenantId = stringOrNull(data?.tenantId);
      if (!tenantId) return;
      this.lapse
        .onInvoicePaid(stringOrNull(data?.subscriptionId), tenantId)
        .catch((err) => this.logger.error({ err }, `Invoice paid not applied for ${tenantId}`));
    });

    const changedKey = toSubscriptionKey(SUBSCRIPTION_CHANGED);
    void pubSub.subscribe(SUBSCRIPTION_CHANGED, (message: Wrapped) => {
      const tenantId = stringOrNull(message[changedKey]?.tenantId);
      if (!tenantId) return;
      this.lapse
        .onSubscriptionChanged(tenantId)
        .catch((err) =>
          this.logger.error({ err }, `Subscription change not applied for ${tenantId}`),
        );
    });
  }
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}
