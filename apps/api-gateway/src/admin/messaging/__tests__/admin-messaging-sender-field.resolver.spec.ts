import { type AuthUser, ErrorCode } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { AccountEventLoaders } from '../account-event.loaders.ts';
import { AdminMessagingSenderFieldResolver } from '../admin-messaging-sender-field.resolver.ts';
import type { AdminMessagingSender } from '../models/admin-messaging-sender.model.ts';

describe('AdminMessagingSenderFieldResolver', () => {
  it.each(['institute', 'reseller'] as const)('should refuse a %s caller', async (scope) => {
    const events = createMock<AccountEventLoaders>();
    const resolver = new AdminMessagingSenderFieldResolver(events);

    await expect(
      resolver.latestAccountEvent(
        createMock<AdminMessagingSender>({ id: 'sender-1' }),
        createMock<AuthUser>({ scope }),
      ),
    ).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
      statusCode: 403,
      message: 'Platform scope required',
    });
    expect(events.latest).not.toHaveBeenCalled();
  });

  it('should answer a platform caller with the event of that sender', async () => {
    const load = vi.fn().mockResolvedValue(null);
    const events = createMock<AccountEventLoaders>({ latest: vi.fn().mockReturnValue({ load }) });

    await new AdminMessagingSenderFieldResolver(events).latestAccountEvent(
      createMock<AdminMessagingSender>({ id: 'sender-1' }),
      createMock<AuthUser>({ scope: 'platform' }),
    );

    expect(load).toHaveBeenCalledWith('sender-1');
  });
});
