import type { AuditEmitter } from '@roviq/audit';
import { BusinessException, ErrorCode, type PlatformContext } from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { AdminMessagingService } from '../../admin/messaging/admin-messaging.service.ts';
import {
  runSenderApply,
  SenderApplyUsageError,
  senderApplyRequest,
} from '../sender-apply.runner.ts';

const OPTIONS = {
  'number-id': '700000000000335',
  'account-id': '900000000000335',
  'display-number': '+919800000678',
  'daily-cap': '250',
};
const TOKEN = 'EAAspec-token-value';

describe('senderApplyRequest', () => {
  it('should read the token from standard input and trim its line end', () => {
    expect(senderApplyRequest({ ...OPTIONS, 'institute-daily-cap': '100' }, `${TOKEN}\n`)).toEqual({
      providerNumberId: '700000000000335',
      providerAccountId: '900000000000335',
      displayNumber: '+919800000678',
      dailyCap: 250,
      instituteDailyCap: 100,
      accessToken: TOKEN,
    });
  });

  it('should leave the institute share unset when the option is absent', () => {
    expect(senderApplyRequest(OPTIONS, TOKEN).instituteDailyCap).toBeNull();
  });

  it.each([
    ['number-id', 'abc', '--number-id must be digits'],
    ['account-id', '12 34', '--account-id must be digits'],
    ['display-number', '9198000', '--display-number must be E.164 with a leading +'],
    ['daily-cap', '0', '--daily-cap must be a whole number of at least 1'],
    ['daily-cap', '2.5', '--daily-cap must be a whole number of at least 1'],
    ['institute-daily-cap', '-1', '--institute-daily-cap must be a whole number of at least 1'],
  ])('should refuse --%s %s', (name, value, message) => {
    expect(() => senderApplyRequest({ ...OPTIONS, [name]: value }, TOKEN)).toThrow(
      new SenderApplyUsageError(message),
    );
  });

  it('should name a missing option', () => {
    expect(() => senderApplyRequest({ ...OPTIONS, 'number-id': undefined }, TOKEN)).toThrow(
      new SenderApplyUsageError('--number-id is required'),
    );
  });

  it('should need only the number id and the token', () => {
    expect(senderApplyRequest({ 'number-id': '700000000000335' }, TOKEN)).toEqual({
      providerNumberId: '700000000000335',
      providerAccountId: null,
      displayNumber: null,
      dailyCap: null,
      instituteDailyCap: null,
      accessToken: TOKEN,
    });
  });

  it('should leave the account unset when --account-id is absent or empty', () => {
    expect(
      senderApplyRequest({ ...OPTIONS, 'account-id': undefined }, TOKEN).providerAccountId,
    ).toBeNull();
    expect(
      senderApplyRequest({ ...OPTIONS, 'account-id': '' }, TOKEN).providerAccountId,
    ).toBeNull();
  });

  it('should refuse an account id that is not digits', () => {
    expect(() => senderApplyRequest({ ...OPTIONS, 'account-id': 'abc' }, TOKEN)).toThrow(
      new SenderApplyUsageError('--account-id must be digits'),
    );
  });

  it('should refuse an empty standard input', () => {
    expect(() => senderApplyRequest(OPTIONS, ' \n')).toThrow(
      new SenderApplyUsageError('The access token is read from standard input; none was given'),
    );
  });

  it('should refuse two lines without repeating them', () => {
    const attempt = () => senderApplyRequest(OPTIONS, `${TOKEN}\nsecond-line`);
    expect(attempt).toThrow(
      new SenderApplyUsageError('The access token on standard input is not one token'),
    );
    try {
      attempt();
    } catch (err) {
      expect(String(err)).not.toContain(TOKEN);
    }
  });
});

describe('runSenderApply', () => {
  const ctx = createMock<PlatformContext>({ userId: '00000000-0000-0000-0000-000000000000' });
  const request = senderApplyRequest(OPTIONS, TOKEN);

  it('should answer the code of a refusal and record nothing', async () => {
    const service = createMock<AdminMessagingService>({
      applyPlatformSender: vi
        .fn()
        .mockRejectedValue(new BusinessException(ErrorCode.MESSAGING_TOKEN_INVALID, 'refused')),
    });
    const audit = createMock<AuditEmitter>({ emit: vi.fn() });

    expect(await runSenderApply({ service, audit, ctx }, request)).toEqual({
      line: 'MESSAGING_TOKEN_INVALID',
      ok: false,
    });
    expect(audit.emit).not.toHaveBeenCalled();
  });

  it('should pass on a failure that is not a refusal', async () => {
    const failure = new Error('connection lost');
    const service = createMock<AdminMessagingService>({
      applyPlatformSender: vi.fn().mockRejectedValue(failure),
    });
    const audit = createMock<AuditEmitter>({ emit: vi.fn() });

    await expect(runSenderApply({ service, audit, ctx }, request)).rejects.toBe(failure);
  });
});
