import { type AuthUser, ErrorCode } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { AccountEventLoaders } from '../account-event.loaders.ts';
import { AdminMessagingSenderFieldResolver } from '../admin-messaging-sender-field.resolver.ts';
import type { DeliveryHealthLoaders } from '../delivery-health.loaders.ts';
import type { AdminMessagingSender } from '../models/admin-messaging-sender.model.ts';
import { canaryCheckOf } from '../repositories/admin-messaging.drizzle-repository.ts';

const SENDER = createMock<AdminMessagingSender>({ id: 'sender-1' });

describe('AdminMessagingSenderFieldResolver', () => {
  it.each(['institute', 'reseller'] as const)('should refuse a %s caller', async (scope) => {
    const events = createMock<AccountEventLoaders>();
    const health = createMock<DeliveryHealthLoaders>();
    const resolver = new AdminMessagingSenderFieldResolver(events, health);
    const refusal = {
      code: ErrorCode.FORBIDDEN,
      statusCode: 403,
      message: 'Platform scope required',
    };

    await expect(
      resolver.latestAccountEvent(SENDER, createMock<AuthUser>({ scope })),
    ).rejects.toMatchObject(refusal);
    await expect(
      resolver.deliveryHealth(SENDER, createMock<AuthUser>({ scope })),
    ).rejects.toMatchObject(refusal);
    expect(events.latest).not.toHaveBeenCalled();
    expect(health.of).not.toHaveBeenCalled();
  });

  it('should answer a platform caller with the event of that sender', async () => {
    const load = vi.fn().mockResolvedValue(null);
    const events = createMock<AccountEventLoaders>({ latest: vi.fn().mockReturnValue({ load }) });

    await new AdminMessagingSenderFieldResolver(
      events,
      createMock<DeliveryHealthLoaders>(),
    ).latestAccountEvent(SENDER, createMock<AuthUser>({ scope: 'platform' }));

    expect(load).toHaveBeenCalledWith('sender-1');
  });

  it('should answer a platform caller with the delivery health of that sender', async () => {
    const record = {
      senderId: 'sender-1',
      unconfirmedLast24h: 3,
      lastFailureCode: 'WA_REJECTED_131049',
      lastFailureAt: new Date('2026-12-12T11:00:00.000Z'),
      canaryChecks: [],
    };
    const load = vi.fn().mockResolvedValue(record);
    const health = createMock<DeliveryHealthLoaders>({ of: vi.fn().mockReturnValue({ load }) });

    const answer = await new AdminMessagingSenderFieldResolver(
      createMock<AccountEventLoaders>(),
      health,
    ).deliveryHealth(SENDER, createMock<AuthUser>({ scope: 'platform' }));

    expect(load).toHaveBeenCalledWith('sender-1');
    expect(answer).toEqual(record);
  });
});

describe('canaryCheckOf', () => {
  const thresholds = {
    authenticationBefore: new Date('2026-12-12T11:58:00.000Z'),
    otherBefore: new Date('2026-12-12T11:45:00.000Z'),
  };
  const at = (time: string) => new Date(`2026-12-12T${time}.000Z`);

  it('should be DELIVERED once a delivery or read report exists', () => {
    expect(
      canaryCheckOf('UTILITY', at('11:00:00'), [{ status: 'READ', code: null }], thresholds),
    ).toEqual({
      category: 'UTILITY',
      sentAt: at('11:00:00'),
      state: 'DELIVERED',
      failureCode: null,
    });
  });

  it('should be FAILED with the code, even beside a delivery report', () => {
    expect(
      canaryCheckOf(
        'AUTHENTICATION',
        at('11:00:00'),
        [
          { status: 'DELIVERED', code: null },
          { status: 'FAILED', code: 'WA_REJECTED_131049' },
        ],
        thresholds,
      ),
    ).toEqual({
      category: 'AUTHENTICATION',
      sentAt: at('11:00:00'),
      state: 'FAILED',
      failureCode: 'WA_REJECTED_131049',
    });
  });

  it.each([
    ['AUTHENTICATION', '11:58:00', 'UNCONFIRMED'],
    ['AUTHENTICATION', '11:58:01', 'WAITING'],
    ['UTILITY', '11:45:00', 'UNCONFIRMED'],
    ['UTILITY', '11:58:00', 'WAITING'],
    [null, '11:44:59', 'UNCONFIRMED'],
  ] as const)('should hold a %s check sent at %s with no report as %s', (category, time, state) => {
    expect(canaryCheckOf(category, at(time), [], thresholds).state).toBe(state);
  });
});
