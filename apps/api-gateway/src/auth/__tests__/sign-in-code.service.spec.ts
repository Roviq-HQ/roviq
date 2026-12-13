import { createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { type AuthUser, type BusinessException, ErrorCode } from '@roviq/common-types';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import type { AuthService } from '../auth.service.ts';
import type { AuthEventService } from '../auth-event.service.ts';
import type {
  SaveOwnPhoneResult,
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

describe('SignInCodeService phone change', () => {
  const REQUEST_ID = '00000000-0000-7000-8000-000000000002';
  const actor = createMock<AuthUser>({ userId: 'user-1', isImpersonated: false });
  const phone = { countryCode: '+91', number: '9876500003' };

  function build(options: {
    saved?: SaveOwnPhoneResult;
    current?: { countryCode: string; number: string; isVerified: boolean } | null;
    userIds?: string[];
  }) {
    const pending = {
      codeHash: createHash('sha256').update('123456').digest('hex'),
      phone,
      userIds: options.userIds ?? ['user-1'],
      purpose: 'CHANGE_PHONE',
    };
    const redis = createMock<Redis>({
      incr: vi.fn().mockResolvedValue(1),
      expire: vi.fn().mockResolvedValue(1),
      get: vi.fn().mockResolvedValue(JSON.stringify(pending)),
      del: vi.fn().mockResolvedValue(1),
      set: vi.fn().mockResolvedValue('OK'),
    });
    const accounts = createMock<SignInCodeRepository>({
      findOwnPrimaryPhone: vi.fn().mockResolvedValue(options.current ?? null),
      saveOwnVerifiedPhone: vi
        .fn()
        .mockResolvedValue(options.saved ?? { kind: 'verified_elsewhere' }),
    });
    const eventBus = createMock<EventBusService>({ emit: vi.fn() });
    const service = new SignInCodeService(
      redis,
      accounts,
      createMock<AuthService>(),
      createMock<AuthEventService>(),
      eventBus,
      null,
    );
    return { service, accounts, eventBus, redis };
  }

  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (err: BusinessException) => err.code,
    );

  it('should save the number the code was sent to', async () => {
    const row = { ...phone, isVerified: true };
    const { service, accounts } = build({ saved: { kind: 'saved', phone: row } });
    await expect(service.confirmPhoneChange(actor, REQUEST_ID, '123456')).resolves.toEqual(row);
    expect(accounts.saveOwnVerifiedPhone).toHaveBeenCalledWith(actor, phone);
  });

  it('should refuse a number another account has verified', async () => {
    const { service } = build({ saved: { kind: 'verified_elsewhere' } });
    expect(await codeOf(service.confirmPhoneChange(actor, REQUEST_ID, '123456'))).toBe(
      ErrorCode.PHONE_NUMBER_VERIFIED_ELSEWHERE,
    );
  });

  it('should not save for a person the code was not sent for', async () => {
    const { service, accounts } = build({ userIds: ['user-2'] });
    expect(await codeOf(service.confirmPhoneChange(actor, REQUEST_ID, '123456'))).toBe(
      ErrorCode.SIGN_IN_CODE_INVALID,
    );
    expect(accounts.saveOwnVerifiedPhone).not.toHaveBeenCalled();
  });

  it('should refuse the saved number when it is verified, and send nothing', async () => {
    const { service, eventBus, redis } = build({ current: { ...phone, isVerified: true } });
    expect(await codeOf(service.requestPhoneChange(actor, phone.number))).toBe(
      ErrorCode.PHONE_NUMBER_ALREADY_VERIFIED,
    );
    expect(redis.incr).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  it('should refuse a text that is not a mobile number', async () => {
    const { service } = build({});
    expect(await codeOf(service.requestPhoneChange(actor, 'not a number'))).toBe(
      ErrorCode.MOBILE_NUMBER_INVALID,
    );
  });
});
