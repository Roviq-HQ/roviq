import type { ConfigService } from '@nestjs/config';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth.service.ts';
import type { AuthEventService } from '../auth-event.service.ts';
import type {
  SignInCodeAccountRecord,
  SignInCodeRepository,
} from '../repositories/sign-in-code.repository.ts';
import {
  SIGN_IN_CODE_MAX_PER_DAY,
  SignInCodeService,
  signInCodeEmail,
  signInTestCodeFrom,
} from '../sign-in-code.service.ts';

const configOf = (values: Record<string, string | undefined>) =>
  createMock<ConfigService>({ get: vi.fn((key: string) => values[key]) });

describe('signInTestCodeFrom', () => {
  it.each(['development', 'test'])('should give the fixed code when NODE_ENV is %s', (nodeEnv) => {
    expect(signInTestCodeFrom(configOf({ NODE_ENV: nodeEnv, SIGN_IN_TEST_CODE: '482913' }))).toBe(
      '482913',
    );
  });

  it.each(['production', 'staging', undefined])(
    'should give none when NODE_ENV is %s, even with the variable set',
    (nodeEnv) => {
      expect(
        signInTestCodeFrom(configOf({ NODE_ENV: nodeEnv, SIGN_IN_TEST_CODE: '482913' })),
      ).toBeNull();
    },
  );

  it('should give none when the variable is unset', () => {
    expect(signInTestCodeFrom(configOf({ NODE_ENV: 'development' }))).toBeNull();
  });
});

describe('signInCodeEmail', () => {
  const account = (userId: string, verifiedEmail: string | null): SignInCodeAccountRecord => ({
    userId,
    firstName: null,
    lastName: null,
    institutes: [],
    verifiedEmail,
  });

  it('should give the verified e-mail of the only account', () => {
    expect(signInCodeEmail([account('user-1', 'teacher@example.com')])).toBe('teacher@example.com');
  });

  it('should give none for an account without a verified e-mail', () => {
    expect(signInCodeEmail([account('user-1', null)])).toBeNull();
  });

  it('should give none for a placeholder address', () => {
    expect(signInCodeEmail([account('user-1', 'user-1@Roviq.Placeholder')])).toBeNull();
  });

  it('should give none when the number opens several accounts or none', () => {
    expect(
      signInCodeEmail([account('user-1', 'a@example.com'), account('user-2', 'b@example.com')]),
    ).toBeNull();
    expect(signInCodeEmail([])).toBeNull();
  });
});

describe('SignInCodeService with the fixed test code', () => {
  function build(sentToday: number) {
    const redis = createMock<Redis>({
      incr: vi.fn().mockResolvedValue(sentToday),
      expire: vi.fn().mockResolvedValue(1),
    });
    const set = vi.fn().mockResolvedValue('OK');
    Object.assign(redis, { set });
    const accounts = createMock<SignInCodeRepository>({
      findAccountsByPhone: vi.fn().mockResolvedValue([
        {
          userId: 'user-1',
          firstName: null,
          lastName: null,
          institutes: [],
          verifiedEmail: null,
        },
      ]),
    });
    const eventBus = createMock<EventBusService>({ emit: vi.fn() });
    const service = new SignInCodeService(
      redis,
      accounts,
      createMock<AuthService>(),
      createMock<AuthEventService>(),
      eventBus,
      '482913',
    );
    return { service, eventBus };
  }

  it('should send the fixed code', async () => {
    const { service, eventBus } = build(1);

    await service.request('9876500002');

    expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.auth.security', {
      tenantId: null,
      userId: 'user-1',
      eventType: 'SIGN_IN_CODE',
      metadata: { otp: '482913', recipientPhone: '+919876500002' },
      scope: 'institute',
      resellerId: null,
    });
  });

  it('should not stop at the daily limit', async () => {
    const { service } = build(SIGN_IN_CODE_MAX_PER_DAY + 1);

    await expect(service.request('9876500002')).resolves.toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      resendAfterSeconds: 30,
      expiresInSeconds: 600,
    });
  });
});
