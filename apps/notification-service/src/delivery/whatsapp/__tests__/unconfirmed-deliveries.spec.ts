import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type {
  DeliveryStatsRepository,
  UnconfirmedCount,
} from '../../../repositories/delivery-stats.repository.ts';
import { alertDay, unconfirmedReadings, unconfirmedWindow } from '../unconfirmed-deliveries.ts';
import { UnconfirmedDeliveryWatch } from '../unconfirmed-delivery-watch.ts';
import { Clock } from '../whatsapp-route.ts';

const SENDER = '019a0000-0000-7000-8000-00000000a001';
const OTHER = '019a0000-0000-7000-8000-00000000a002';

describe('unconfirmedWindow', () => {
  it('should give a sign-in code 2 minutes, every other message 15, and look back 24 hours', () => {
    const now = new Date('2026-12-12T12:00:00.000Z');

    expect(unconfirmedWindow(now)).toEqual({
      since: new Date('2026-12-11T12:00:00.000Z'),
      authenticationBefore: new Date('2026-12-12T11:58:00.000Z'),
      otherBefore: new Date('2026-12-12T11:45:00.000Z'),
    });
  });
});

describe('unconfirmedReadings', () => {
  it('should report every category over all senders, 0 included, so a rule clears', () => {
    const counts: UnconfirmedCount[] = [
      { senderId: SENDER, category: 'AUTHENTICATION', count: 4 },
      { senderId: OTHER, category: 'AUTHENTICATION', count: 1 },
      { senderId: SENDER, category: null, count: 2 },
    ];

    expect(unconfirmedReadings(counts)).toEqual([
      { category: 'UTILITY', count: 0 },
      { category: 'AUTHENTICATION', count: 5 },
      { category: 'MARKETING', count: 0 },
      { category: 'none', count: 2 },
    ]);
  });
});

describe('alertDay', () => {
  it('should be the India calendar day', () => {
    expect(alertDay(new Date('2026-12-12T18:29:59.000Z'))).toBe('2026-12-12');
    expect(alertDay(new Date('2026-12-12T18:30:00.000Z'))).toBe('2026-12-13');
  });
});

describe('UnconfirmedDeliveryWatch', () => {
  function build(counts: UnconfirmedCount[]) {
    const countUnconfirmedWhatsApp = vi
      .fn<DeliveryStatsRepository['countUnconfirmedWhatsApp']>()
      .mockResolvedValue(counts);
    const stats = createMock<DeliveryStatsRepository>({ countUnconfirmedWhatsApp });
    const clock = new Clock();
    const now = vi.spyOn(clock, 'now').mockReturnValue(new Date('2026-12-12T12:00:00.000Z'));
    const emit = vi.fn<EventBusService['emit']>();
    const watch = new UnconfirmedDeliveryWatch(stats, clock, createMock<EventBusService>({ emit }));
    return { watch, emit, now, countUnconfirmedWhatsApp };
  }

  it('should emit one event per sender and category with the count and the day', async () => {
    const { watch, emit, countUnconfirmedWhatsApp } = build([
      { senderId: SENDER, category: 'AUTHENTICATION', count: 4 },
      { senderId: SENDER, category: null, count: 2 },
    ]);

    expect(await watch.check()).toBe(2);

    expect(countUnconfirmedWhatsApp).toHaveBeenCalledWith(
      unconfirmedWindow(new Date('2026-12-12T12:00:00.000Z')),
    );
    expect(emit.mock.calls).toEqual([
      [
        EVENT_PATTERNS.NOTIFICATION.MESSAGING_DELIVERIES_UNCONFIRMED,
        {
          senderId: SENDER,
          category: 'AUTHENTICATION',
          day: '2026-12-12',
          count: 4,
          tenantId: null,
        },
      ],
      [
        EVENT_PATTERNS.NOTIFICATION.MESSAGING_DELIVERIES_UNCONFIRMED,
        { senderId: SENDER, category: null, day: '2026-12-12', count: 2, tenantId: null },
      ],
    ]);
  });

  it('should not emit the same sender and category again on the same day, and emit again the next day', async () => {
    const { watch, emit, now } = build([
      { senderId: SENDER, category: 'AUTHENTICATION', count: 4 },
    ]);

    await watch.check();
    expect(await watch.check()).toBe(0);
    expect(emit).toHaveBeenCalledTimes(1);

    now.mockReturnValue(new Date('2026-12-13T12:00:00.000Z'));
    expect(await watch.check()).toBe(1);
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('should emit nothing when every delivery was reported on', async () => {
    const { watch, emit } = build([]);

    expect(await watch.check()).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });
});
