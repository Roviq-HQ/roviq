import type { DrizzleDB } from '@roviq/database';
import { createMock } from '@roviq/testing';
import { Redis } from 'ioredis';
import { vi } from 'vitest';
import { RecipientAllowList } from '../config/sandbox-allow-list.ts';
import type { ProviderBreaker } from '../delivery/rate/provider-breaker.ts';
import type { SenderRateLimiter } from '../delivery/rate/sender-rate-limiter.ts';
import { SandboxGate } from '../delivery/sandbox-gate.ts';
import type { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts.ts';
import { ContactReadDrizzleRepository } from '../repositories/contact-read.drizzle-repository.ts';

/**
 * For specs about something else: every sender has a token, every breaker is closed and no
 * usage is watched. The
 * rate and breaker specs use the real classes on a real Redis instead (`testRedis`).
 */
export function noDeliveryLimits(): [SenderRateLimiter, ProviderBreaker, SenderUsageAlerts] {
  return [
    createMock<SenderRateLimiter>({
      take: vi.fn().mockResolvedValue({ ok: true }),
      throttle: vi.fn().mockResolvedValue(new Date()),
    }),
    createMock<ProviderBreaker>({
      allow: vi.fn().mockResolvedValue({ ok: true }),
      succeeded: vi.fn().mockResolvedValue(undefined),
      failed: vi.fn().mockResolvedValue(false),
      trip: vi.fn().mockResolvedValue(false),
    }),
    noUsageAlerts(),
  ];
}

/** For specs about something else: nothing is checked after a send. */
export function noUsageAlerts(): SenderUsageAlerts {
  return createMock<SenderUsageAlerts>({ check: vi.fn() });
}

/**
 * This instance's dev Redis, database 15, so test keys never mix with the dev app's. Keys are
 * per sender id or per provider name made for the run, so specs running at once do not meet.
 */
export function testRedis(): Redis {
  const url =
    process.env.REDIS_TEST_URL ??
    `redis://:roviq_redis_dev@localhost:${process.env.DEV_REDIS_PORT ?? '6379'}/15`;
  return new Redis(url, { maxRetriesPerRequest: 1 });
}

/**
 * The real gate with an empty allow-list: a real institute's message must pass it, so every
 * spec that sends through it also proves real institutes are not held back.
 */
export function emptyAllowList(db: DrizzleDB): SandboxGate {
  return new SandboxGate(new RecipientAllowList([], []), new ContactReadDrizzleRepository(db));
}
