import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ProviderBreaker } from '../../delivery/rate/provider-breaker.ts';
import type { AccountEvent } from '../../delivery/whatsapp/account-events.ts';
import type { SenderUsageAlerts } from '../../delivery/whatsapp/sender-usage-alerts.ts';
import type {
  AccountEventResult,
  AccountSenderState,
  MessagingAccountRepository,
} from '../../repositories/messaging-account.repository.ts';
import type { NotificationMetrics } from '../../telemetry/notification-metrics.ts';
import { decideAccountEvent, MessagingAccountEvents } from '../messaging-account-events.service.ts';

const event = (over: Partial<AccountEvent> = {}): AccountEvent => ({
  providerAccountId: 'acct-1',
  field: 'account_update',
  kind: 'ACCOUNT_DELETED',
  eventKey: 'k',
  occurredAt: null,
  receivedAt: new Date('2026-11-23T06:30:00.000Z'),
  alert: 'RESTRICTED',
  blocks: true,
  detail: {},
  ...over,
});
const sender = (over: Partial<AccountSenderState> = {}): AccountSenderState => ({
  id: 's1',
  scope: 'institute',
  status: 'ACTIVE',
  provider: 'whatsapp_cloud',
  dailyCap: 1000,
  providerDailyLimit: null,
  concerned: true,
  limitOutdated: false,
  qualityOutdated: false,
  ...over,
});

describe('decideAccountEvent', () => {
  it('should block active and paused senders, and leave a blocked one', () => {
    const decision = decideAccountEvent(event(), [
      sender(),
      sender({ id: 's2', status: 'PAUSED' }),
      sender({ id: 's3', status: 'BLOCKED' }),
    ]);

    expect(decision).toEqual({ blockIds: ['s1', 's2'], alert: 'RESTRICTED' });
  });

  it("should name the platform's own account, whose block stops institutes without a sender", () => {
    expect(
      decideAccountEvent(event(), [sender(), sender({ id: 's2', scope: 'platform' })]).alert,
    ).toBe('PLATFORM_RESTRICTED');
  });

  it('should never activate a sender when a restriction ends', () => {
    expect(
      decideAccountEvent(event({ blocks: undefined, alert: 'LIFTED' }), [
        sender({ status: 'BLOCKED', scope: 'platform' }),
      ]),
    ).toEqual({ blockIds: [], alert: 'LIFTED' });
  });

  it.each([
    ['below the limit known before', 500, 1000, 'LIMIT_LOWERED'],
    ['below the cap when none was known', 500, null, 'LIMIT_LOWERED'],
    ['raised', 5000, 1000, null],
    ['the same', 1000, 1000, null],
    ['above the cap when none was known', 2000, null, null],
  ])('a limit %s', (_case, dailyLimit, providerDailyLimit, alert) => {
    const limit = event({ alert: null, blocks: undefined, dailyLimit });

    expect(decideAccountEvent(limit, [sender({ providerDailyLimit })]).alert).toBe(alert);
    expect(
      decideAccountEvent(limit, [sender({ providerDailyLimit, concerned: false })]).alert,
    ).toBe(null);
  });
});

describe('a reading that is not applied', () => {
  const late = { limitOutdated: true, qualityOutdated: true };

  it.each([
    ['a flag', { alert: 'FLAGGED', quality: 'FLAGGED' }],
    ['a low quality', { alert: 'QUALITY_LOW', quality: 'RED' }],
    ['a lowered limit', { alert: 'LIMIT_LOWERED', dailyLimit: 5 }],
    ['a limit under the known one', { alert: null, dailyLimit: 5 }],
  ] as const)('%s does not alert', (_case, over) => {
    const reading = event({ blocks: undefined, ...over });

    expect(decideAccountEvent(reading, [sender(late)]).alert).toBeNull();
    expect(decideAccountEvent(reading, [sender(late), sender({ id: 's2' })]).alert).not.toBeNull();
  });

  it('still blocks and alerts when the late event is a restriction', () => {
    expect(decideAccountEvent(event(), [sender(late)])).toEqual({
      blockIds: ['s1'],
      alert: 'RESTRICTED',
    });
  });

  it('alerts about the lowered limit when only the quality is outdated', () => {
    const both = event({ blocks: undefined, alert: 'QUALITY_LOW', quality: 'RED', dailyLimit: 5 });

    expect(decideAccountEvent(both, [sender({ qualityOutdated: true })]).alert).toBe(
      'LIMIT_LOWERED',
    );
  });
});

describe('MessagingAccountEvents', () => {
  function setup(result: AccountEventResult) {
    const accounts = createMock<MessagingAccountRepository>({
      record: vi.fn().mockResolvedValue(result),
    });
    const breaker = createMock<ProviderBreaker>({ trip: vi.fn().mockResolvedValue(true) });
    const usage = createMock<SenderUsageAlerts>({ check: vi.fn() });
    const metrics = createMock<NotificationMetrics>();
    const service = new MessagingAccountEvents(accounts, breaker, usage, metrics);
    return { service, accounts, breaker, usage, metrics };
  }
  const recorded = (over: Partial<Extract<AccountEventResult, { kind: 'recorded' }>> = {}) => ({
    kind: 'recorded' as const,
    alert: null,
    blocked: [],
    limitChanged: [],
    ...over,
  });

  it('should open the breaker of every blocked sender', async () => {
    const { service, breaker, metrics } = setup(
      recorded({ blocked: [{ id: 's1', provider: 'whatsapp_cloud' }] }),
    );

    await service.handle([event()]);

    expect(breaker.trip).toHaveBeenCalledWith('sender:s1');
    expect(metrics.breakerOpened).toHaveBeenCalledWith(
      'WHATSAPP',
      'whatsapp_cloud',
      'WA_SENDER_BLOCKED',
    );
  });

  it('should accept the event when Redis is down: the stored status alone stops the sender', async () => {
    const { service, breaker } = setup(
      recorded({ blocked: [{ id: 's1', provider: 'whatsapp_cloud' }] }),
    );
    vi.mocked(breaker.trip).mockRejectedValue(new Error('redis down'));

    await expect(service.handle([event()])).resolves.toBeUndefined();
  });

  it('should have the usage checked again after a changed limit', async () => {
    const { service, usage } = setup(recorded({ limitChanged: ['s1'] }));

    await service.handle([event({ blocks: undefined, dailyLimit: 5 })]);

    expect(usage.check).toHaveBeenCalledWith('s1', null);
  });

  it('should open the breaker again when a repeat finds the sender still blocked', async () => {
    const { service, breaker, usage } = setup({
      kind: 'duplicate',
      blocked: [{ id: 's1', provider: 'whatsapp_cloud' }],
    });

    await service.handle([event()]);

    expect(breaker.trip).toHaveBeenCalledWith('sender:s1');
    expect(usage.check).not.toHaveBeenCalled();
  });

  it('should handle the events after one that failed, and then fail', async () => {
    const { service, accounts } = setup(recorded());
    vi.mocked(accounts.record).mockRejectedValueOnce(new Error('database down'));

    await expect(service.handle([event(), event({ eventKey: 'k2' })])).rejects.toThrow(
      'database down',
    );

    expect(accounts.record).toHaveBeenCalledTimes(2);
  });

  it.each([{ kind: 'duplicate' as const, blocked: [] }, { kind: 'unknown_account' as const }])(
    'should do nothing more for $kind',
    async (result) => {
      const { service, breaker, usage } = setup(result);

      await service.handle([event()]);

      expect(breaker.trip).not.toHaveBeenCalled();
      expect(usage.check).not.toHaveBeenCalled();
    },
  );
});
