import type { ClientProxy } from '@nestjs/microservices';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import type { Redis, RedisKey } from 'ioredis';
import { EMPTY } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntitlementCacheConsumer } from '../entitlement-cache.consumer.ts';

type RedisDel = (...keys: (RedisKey | RedisKey[])[]) => Promise<number>;

const TENANT_ID = '00000000-0000-7000-a000-000000000001';

describe('EntitlementCacheConsumer', () => {
  let del: ReturnType<typeof vi.fn<RedisDel>>;
  let eventBus: EventBusService;

  beforeEach(() => {
    del = vi.fn<RedisDel>().mockResolvedValue(1);
    new EntitlementCacheConsumer(createMock<Redis>({ del })).onModuleInit();
    // The real bus, so the test breaks if the shape it publishes ever changes.
    eventBus = new EventBusService(createMock<ClientProxy>({ emit: vi.fn(() => EMPTY) }));
  });

  it("should drop the institute's cached entitlements when its subscription changes", async () => {
    eventBus.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, {
      subscriptionId: '00000000-0000-7000-a000-000000000002',
      tenantId: TENANT_ID,
      resellerId: '00000000-0000-7000-a000-000000000004',
      planId: '00000000-0000-7000-a000-000000000003',
      status: 'ACTIVE',
    });

    await vi.waitFor(() => expect(del).toHaveBeenCalledWith(`entitlements:${TENANT_ID}`));
  });

  it("should drop a subscribed institute's cached entitlements when its plan's entitlements change", async () => {
    eventBus.emit(EVENT_PATTERNS.BILLING.plan.entitlements_changed, {
      planId: '00000000-0000-7000-a000-000000000003',
      tenantId: TENANT_ID,
    });

    await vi.waitFor(() => expect(del).toHaveBeenCalledWith(`entitlements:${TENANT_ID}`));
  });
});
