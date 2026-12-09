import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { entitlementCacheKey } from '@roviq/entitlements';
import { toSubscriptionKey } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { pubSub } from '@roviq/pubsub';
import { REDIS_CLIENT } from '@roviq/redis';
import type { Redis } from 'ioredis';

// Every subscription event (created, activated, plan changed, cancelled …) is also published
// under the first subject, so a new event type cannot be forgotten here. A plan edit that
// changes entitlements publishes the second once per subscribed institute.
const SUBJECTS = [
  EVENT_PATTERNS.BILLING.subscription.status_changed,
  EVENT_PATTERNS.BILLING.plan.entitlements_changed,
] as const;

/** Drops an institute's cached entitlements whenever its subscription or its plan changes. */
@Injectable()
export class EntitlementCacheConsumer implements OnModuleInit {
  private readonly logger = new Logger(EntitlementCacheConsumer.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  onModuleInit() {
    for (const subject of SUBJECTS) {
      // The event bus publishes the payload under its GraphQL subscription field name.
      const payloadKey = toSubscriptionKey(subject);
      void pubSub.subscribe(subject, (message: Record<string, { tenantId?: unknown }>) => {
        const tenantId = message[payloadKey]?.tenantId;
        if (typeof tenantId !== 'string' || !tenantId) return;
        this.redis
          .del(entitlementCacheKey(tenantId))
          .then(() => this.logger.debug(`Entitlement cache dropped for ${tenantId}`))
          .catch((err) =>
            this.logger.warn({ err }, `Failed to drop entitlement cache for ${tenantId}`),
          );
      });
    }
  }
}
