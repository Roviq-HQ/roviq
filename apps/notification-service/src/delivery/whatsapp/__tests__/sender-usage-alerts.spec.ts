import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SenderUsageRepository } from '../../../repositories/sender-usage.repository.ts';
import { SenderUsageAlerts, USAGE_SHUTDOWN_WAIT_MS } from '../sender-usage-alerts.ts';
import { Clock } from '../whatsapp-route.ts';

function newAlerts(
  repository: SenderUsageRepository,
  eventBus: EventBusService = createMock<EventBusService>(),
) {
  return new SenderUsageAlerts(repository, new Clock(), eventBus);
}

describe('SenderUsageAlerts', () => {
  it('runs one check of a sender at a time and covers what came meanwhile', async () => {
    let open = 0;
    let most = 0;
    const watched = createMock<SenderUsageRepository>({
      findNewlyReached: vi.fn(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setImmediate(resolve));
        open -= 1;
        return [{ instituteId: null, threshold: 100, sent: 10, cap: 10 }];
      }),
    });
    const emit = vi.fn();
    const alerts = newAlerts(watched, createMock<EventBusService>({ emit }));

    for (let message = 0; message < 50; message += 1) {
      alerts.check('sender', message % 2 === 0 ? 'institute-a' : 'institute-b');
    }
    await alerts.settled();

    expect(most).toBe(1);
    expect(watched.findNewlyReached).toHaveBeenCalledTimes(2);
    expect(watched.findNewlyReached).toHaveBeenLastCalledWith(
      expect.objectContaining({
        senderId: 'sender',
        instituteIds: expect.arrayContaining(['institute-a', 'institute-b']),
      }),
    );
    expect(emit).toHaveBeenLastCalledWith(
      'NOTIFICATION.messaging_sender.usage_reached',
      expect.objectContaining({ senderId: 'sender', threshold: 100 }),
    );
  });

  it('a check that comes in as the last one ends is not lost', async () => {
    const calls: (() => void)[] = [];
    const repository = createMock<SenderUsageRepository>({
      findNewlyReached: vi.fn(async () => {
        // Runs in the microtasks around the end of the check.
        queueMicrotask(() => calls.shift()?.());
        return [];
      }),
    });
    const alerts = newAlerts(repository);
    let asked = 1;
    const askAgainAfter = (turns: number): void => {
      if (turns > 0) {
        queueMicrotask(() => askAgainAfter(turns - 1));
        return;
      }
      asked += 1;
      alerts.check('sender', null);
    };
    for (let turns = 0; turns < 8; turns += 1) calls.push(() => askAgainAfter(turns));

    alerts.check('sender', null);
    await alerts.settled();
    await new Promise((resolve) => setImmediate(resolve));
    await alerts.settled();

    expect(asked).toBe(9);
    expect(repository.findNewlyReached).toHaveBeenCalledTimes(9);
  });

  it('does not wait longer than its cap', async () => {
    const stuck = createMock<SenderUsageRepository>({
      findNewlyReached: vi.fn(() => new Promise<never>(() => {})),
    });
    const alerts = newAlerts(stuck);
    alerts.check('sender', null);
    const started = Date.now();

    await alerts.beforeApplicationShutdown();

    expect(Date.now() - started).toBeLessThan(USAGE_SHUTDOWN_WAIT_MS + 1_000);
  });
});
