import type { JetStreamContext } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { SenderUsageRepository } from '../../repositories/sender-usage.repository.ts';
import type { NotificationDispatcher } from '../../services/notification-dispatcher.service.ts';
import { MessagingSenderListener } from '../messaging-sender.listener.ts';

const SENDER = '019a0000-0000-7000-8000-00000000a001';
const MANAGER = { userId: '019a0000-0000-7000-8000-0000000000b1' };
const EVENT = {
  senderId: SENDER,
  category: 'AUTHENTICATION',
  day: '2026-12-12',
  count: 4,
  tenantId: null,
};
const CTX = createMock<JetStreamContext>({
  getStream: vi.fn().mockReturnValue('NOTIFICATION'),
  getSequence: vi.fn().mockReturnValue({ stream: 7, consumer: 1 }),
});

function build(over: { details?: unknown; managers?: unknown[] } = {}) {
  const dispatch = vi.fn<NotificationDispatcher['dispatch']>().mockResolvedValue(undefined);
  const usage = createMock<SenderUsageRepository>({
    findDetails: vi
      .fn()
      .mockResolvedValue(
        'details' in over
          ? over.details
          : { displayNumber: '+910000000000', owner: null, shareOf: null },
      ),
    findManagers: vi.fn().mockResolvedValue(over.managers ?? [MANAGER]),
  });
  const listener = new MessagingSenderListener(
    createMock<NotificationDispatcher>({ dispatch }),
    usage,
  );
  return { listener, dispatch, usage };
}

describe('MessagingSenderListener: unconfirmed deliveries (#689)', () => {
  it('should tell the sender managers once per sender, category and day, by the dedupe key', async () => {
    const { listener, dispatch, usage } = build();

    await listener.handleDeliveriesUnconfirmed(EVENT, CTX);

    expect(usage.findDetails).toHaveBeenCalledWith(SENDER, null);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
      message: {
        type: 'MESSAGING_DELIVERIES_UNCONFIRMED',
        params: {
          senderId: SENDER,
          displayNumber: '+910000000000',
          owner: null,
          category: 'AUTHENTICATION',
          count: 4,
        },
      },
      audience: { scope: 'platform', tenantId: null, resellerId: null },
      recipients: [MANAGER],
      dedupeKey: `deliveries-unconfirmed:${SENDER}:AUTHENTICATION:2026-12-12`,
      inApp: true,
    });
  });

  it('should key messages sent without a template as "none"', async () => {
    const { listener, dispatch } = build();

    await listener.handleDeliveriesUnconfirmed({ ...EVENT, category: null }, CTX);

    expect(dispatch.mock.calls[0]?.[0].dedupeKey).toBe(
      `deliveries-unconfirmed:${SENDER}:none:2026-12-12`,
    );
  });

  it.each([
    ['the sender is gone', { details: null }],
    ['nobody manages senders', { managers: [] }],
  ])('should send nothing when %s', async (_case, over) => {
    const { listener, dispatch } = build(over);

    await listener.handleDeliveriesUnconfirmed(EVENT, CTX);

    expect(dispatch).not.toHaveBeenCalled();
  });

  it('should refuse a payload that is not the event', async () => {
    const { listener, dispatch } = build();

    await expect(
      listener.handleDeliveriesUnconfirmed({ ...EVENT, count: 0 }, CTX),
    ).rejects.toThrow();
    expect(dispatch).not.toHaveBeenCalled();
  });
});
