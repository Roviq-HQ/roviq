import type { ConfigService } from '@nestjs/config';
import type { PlatformContext } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationHealthService } from '../notification-health.service.ts';
import { NotificationHealthRepository } from '../repositories/notification-health.repository.ts';

/** An instant given as India time (UTC+05:30). */
const ist = (local: string) => new Date(`${local}+05:30`);

function serviceWith(settings: Record<string, string>) {
  const repo = createMock<NotificationHealthRepository>({
    latestCanarySuccess: vi.fn().mockResolvedValue([]),
    countSendsSince: vi.fn().mockResolvedValue([]),
  });
  const config = createMock<ConfigService>({ get: vi.fn((key: string) => settings[key]) });
  return new NotificationHealthService(repo, config);
}

const ctx = createMock<PlatformContext>();

describe('NotificationHealthService canary expected time', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("should hold Saturday's second-last run through Sunday with the default timetable", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: ist('2026-12-13T12:00:00') });

    const health = await serviceWith({}).get(ctx);

    expect(health.canaryExpectedSince).toEqual(ist('2026-12-12T14:00:00'));
  });

  it('should follow the timetable settings', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: ist('2026-12-13T12:00:00') });

    const health = await serviceWith({
      NOTIFICATION_CANARY_WINDOWS: '08:00-12:00/60',
      NOTIFICATION_CANARY_DAYS: 'SUN',
    }).get(ctx);

    expect(health.canaryExpectedSince).toEqual(ist('2026-12-13T10:00:00'));
  });
});
