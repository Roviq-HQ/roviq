import { ErrorCode, type MessagingSenderStatus, type PlatformContext } from '@roviq/common-types';
import type { MessagingTokenCipher } from '@roviq/crypto';
import type { EventBusService } from '@roviq/event-bus';
import { createMock } from '@roviq/testing';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { AdminMessagingService, DEFAULT_DAILY_CAP } from '../admin-messaging.service.ts';
import type { RegisterMessagingSenderInput } from '../dto/messaging-sender.dto.ts';
import type { AdminMessagingRepository } from '../repositories/admin-messaging.repository.ts';
import type { MessagingSenderRecord } from '../repositories/types.ts';
import type {
  AccountAccess,
  AccountNumbers,
  WhatsAppProviderClient,
} from '../whatsapp-provider-client.ts';

const TOKEN = 'unit-spec-secret-token';
const CIPHERTEXT = Buffer.from('sealed');
const ID = '00000000-0000-7000-a000-0000000000aa';
const TENANT = '00000000-0000-7000-a000-0000000000bb';
const ACCOUNT = '900000000000777';

const ctx: PlatformContext = {
  _scope: 'platform',
  scope: 'platform',
  userId: '00000000-0000-7000-a000-0000000000cc',
  membershipId: '00000000-0000-7000-a000-0000000000dd',
  roleId: '00000000-0000-7000-a000-0000000000ee',
  type: 'access',
};

function sender(overrides: Partial<MessagingSenderRecord> = {}): MessagingSenderRecord {
  return {
    id: ID,
    scope: 'institute',
    tenantId: TENANT,
    providerNumberId: 'pn-1',
    providerAccountId: ACCOUNT,
    displayNumber: '+919876543210',
    status: 'ACTIVE',
    dailyCap: 100,
    instituteDailyCap: null,
    messagesPerSecond: 10,
    qualityRating: null,
    providerDailyLimit: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    ...overrides,
  };
}

const NUMBERS: AccountNumbers = {
  kind: 'ok',
  accountName: 'Campus alerts',
  numbers: [{ providerNumberId: 'pn-1', displayNumber: '+919876543210', verifiedName: 'Campus' }],
};

function setup(
  repoOverrides: Partial<AdminMessagingRepository> = {},
  check: AccountAccess = 'ok',
  providerOverrides: Partial<WhatsAppProviderClient> = {},
) {
  const repo = createMock<AdminMessagingRepository>(repoOverrides);
  const cipher = createMock<MessagingTokenCipher>({
    encrypt: vi.fn(() => CIPHERTEXT),
    decrypt: vi.fn(() => TOKEN),
  });
  const redis = createMock<Redis>({ del: vi.fn().mockResolvedValue(2) });
  const accounts = createMock<WhatsAppProviderClient>({
    permissions: vi.fn(async () => ({
      kind: 'ok' as const,
      granted: new Set(['whatsapp_business_management', 'whatsapp_business_messaging']),
    })),
    templateAccess: vi.fn(async () => check),
    accountNumbers: vi.fn(async () => (check === 'ok' ? NUMBERS : { kind: check })),
    grantedAccounts: vi.fn(async () => ({ kind: 'ok' as const, accountIds: [ACCOUNT] })),
    ...providerOverrides,
  });
  const eventBus = createMock<EventBusService>({ emit: vi.fn() });
  return {
    repo,
    cipher,
    redis,
    accounts,
    eventBus,
    service: new AdminMessagingService(repo, cipher, redis, accounts, eventBus),
  };
}

const input: RegisterMessagingSenderInput = {
  tenantId: TENANT,
  providerNumberId: 'pn-1',
  providerAccountId: ACCOUNT,
  displayNumber: '+919876543210',
  accessToken: TOKEN,
  dailyCap: 100,
};

describe('AdminMessagingService.register', () => {
  it('should hand the repository the ciphertext, never the token', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const { service, cipher } = setup({ register });

    await expect(service.register(ctx, input)).resolves.toEqual(sender());

    expect(cipher.encrypt).toHaveBeenCalledWith(TOKEN);
    expect(register).toHaveBeenCalledWith(ctx, {
      tenantId: TENANT,
      providerNumberId: 'pn-1',
      providerAccountId: ACCOUNT,
      displayNumber: '+919876543210',
      accessTokenEncrypted: CIPHERTEXT,
      dailyCap: 100,
      instituteDailyCap: null,
    });
    expect(JSON.stringify(register.mock.calls)).not.toContain(TOKEN);
  });

  it('should register the platform sender when tenantId is absent', async () => {
    const register = vi.fn(async () => ({
      kind: 'ok' as const,
      sender: sender({ scope: 'platform', tenantId: null, instituteDailyCap: 10 }),
    }));
    const { service } = setup({ register });

    await service.register(ctx, { ...input, tenantId: undefined, instituteDailyCap: 10 });

    expect(register).toHaveBeenCalledWith(ctx, {
      tenantId: null,
      providerNumberId: 'pn-1',
      providerAccountId: ACCOUNT,
      displayNumber: '+919876543210',
      accessTokenEncrypted: CIPHERTEXT,
      dailyCap: 100,
      instituteDailyCap: 10,
    });
  });

  it("should refuse instituteDailyCap on an institute's sender before writing", async () => {
    const { service, repo, cipher } = setup();

    await expect(service.register(ctx, { ...input, instituteDailyCap: 5 })).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
    });
    expect(repo.register).not.toHaveBeenCalled();
    expect(cipher.encrypt).not.toHaveBeenCalled();
  });

  it.each([
    ['institute_not_found' as const, ErrorCode.INSTITUTE_NOT_FOUND],
    ['sender_exists' as const, ErrorCode.MESSAGING_SENDER_EXISTS],
  ])('should turn %s into %s', async (kind, code) => {
    const { service } = setup({ register: vi.fn(async () => ({ kind })) });

    await expect(service.register(ctx, input)).rejects.toMatchObject({ code });
  });

  it('should keep the token out of the refusal message', async () => {
    const { service } = setup({
      register: vi.fn(async () => ({ kind: 'sender_exists' as const })),
    });

    const error = await service.register(ctx, input).catch((e: unknown) => e);

    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String(error)).not.toContain(TOKEN);
  });
});

describe('AdminMessagingService.update', () => {
  it('should answer MESSAGING_SENDER_NOT_FOUND for a missing sender', async () => {
    const { service, repo } = setup({ findById: vi.fn(async () => null) });

    await expect(service.update(ctx, ID, { dailyCap: 5 })).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_SENDER_NOT_FOUND,
    });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("should refuse instituteDailyCap on an institute's sender", async () => {
    const { service, repo } = setup({ findById: vi.fn(async () => sender()) });

    await expect(service.update(ctx, ID, { instituteDailyCap: 5 })).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
    });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("should pass null through to clear the platform sender's share limit", async () => {
    const platform = sender({ scope: 'platform', tenantId: null, instituteDailyCap: 5 });
    const update = vi.fn(async () => ({ ...platform, instituteDailyCap: null }));
    const { service } = setup({ findById: vi.fn(async () => platform), update });

    await service.update(ctx, ID, { instituteDailyCap: null });

    expect(update).toHaveBeenCalledWith(ctx, ID, { instituteDailyCap: null });
  });

  it('should pass the messages per second through', async () => {
    const update = vi.fn(async () => sender({ messagesPerSecond: 80 }));
    const { service } = setup({ findById: vi.fn(async () => sender()), update });

    await service.update(ctx, ID, { messagesPerSecond: 80 });

    expect(update).toHaveBeenCalledWith(ctx, ID, { messagesPerSecond: 80 });
  });
});

describe('AdminMessagingService.rotateToken', () => {
  it('should store the new ciphertext', async () => {
    const replaceToken = vi.fn(async () => sender());
    const { service, cipher } = setup({ findById: vi.fn(async () => sender()), replaceToken });

    await service.rotateToken(ctx, ID, 'new-token');

    expect(cipher.encrypt).toHaveBeenCalledWith('new-token');
    expect(replaceToken).toHaveBeenCalledWith(ctx, ID, CIPHERTEXT);
  });

  it('should answer MESSAGING_SENDER_NOT_FOUND for a missing sender', async () => {
    const { service } = setup({ findById: vi.fn(async () => null) });

    await expect(service.rotateToken(ctx, ID, 'new-token')).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_SENDER_NOT_FOUND,
    });
  });

  it('should refuse a token the provider will not let manage the account, and keep the old one', async () => {
    const replaceToken = vi.fn(async () => sender());
    const { service } = setup({ findById: vi.fn(async () => sender()), replaceToken }, 'denied');

    await expect(service.rotateToken(ctx, ID, 'new-token')).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES,
    });
    expect(replaceToken).not.toHaveBeenCalled();
  });
});

describe('AdminMessagingService WhatsApp templates (ROV-333)', () => {
  it("should set a sender's account only when its stored token may manage that account", async () => {
    const update = vi.fn(async () => sender());
    const ok = setup({
      findById: vi.fn(async () => sender({ providerAccountId: null })),
      findTokenEncrypted: vi.fn(async () => CIPHERTEXT),
      update,
    });
    await ok.service.update(ctx, ID, { providerAccountId: ACCOUNT });
    expect(ok.accounts.templateAccess).toHaveBeenCalledWith(ACCOUNT, TOKEN);
    expect(update).toHaveBeenCalled();

    const refusedUpdate = vi.fn(async () => sender());
    const refused = setup(
      {
        findById: vi.fn(async () => sender({ providerAccountId: null })),
        findTokenEncrypted: vi.fn(async () => CIPHERTEXT),
        update: refusedUpdate,
      },
      'denied',
    );
    await expect(
      refused.service.update(ctx, ID, { providerAccountId: '900000000000111' }),
    ).rejects.toMatchObject({ code: ErrorCode.MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES });
    expect(refusedUpdate).not.toHaveBeenCalled();
    expect(refused.eventBus.emit).not.toHaveBeenCalled();
  });

  it('should check the token before storing anything, and ask for a sync after', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const { service, accounts, eventBus } = setup({ register });

    await service.register(ctx, input);

    expect(accounts.accountNumbers).toHaveBeenCalledWith(ACCOUNT, TOKEN);
    expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.whatsapp_templates.sync_requested', {
      providerAccountId: ACCOUNT,
      tenantId: null,
    });
  });

  it.each([
    ['denied' as const, ErrorCode.MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES],
    ['not_found' as const, ErrorCode.MESSAGING_ACCOUNT_NOT_FOUND],
    ['invalid_token' as const, ErrorCode.MESSAGING_TOKEN_INVALID],
    ['unreachable' as const, ErrorCode.MESSAGING_PROVIDER_UNREACHABLE],
  ])('should store nothing and ask for no sync when the check answers %s', async (check, code) => {
    const { service, repo, eventBus } = setup({}, check);

    await expect(service.register(ctx, input)).rejects.toMatchObject({ code });
    expect(repo.register).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });

  it('should refuse a sync request for a sender without an account', async () => {
    const { service, eventBus } = setup({
      findById: vi.fn(async () => sender({ providerAccountId: null })),
    });

    await expect(service.syncTemplates(ctx, ID)).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_SENDER_ACCOUNT_MISSING,
    });
    expect(eventBus.emit).not.toHaveBeenCalled();
  });
});

describe('AdminMessagingService status transitions', () => {
  const cases: ['pause' | 'activate' | 'block', MessagingSenderStatus, MessagingSenderStatus][] = [
    ['pause', 'ACTIVE', 'PAUSED'],
    ['activate', 'PAUSED', 'ACTIVE'],
    ['activate', 'BLOCKED', 'ACTIVE'],
    ['block', 'ACTIVE', 'BLOCKED'],
    ['block', 'PAUSED', 'BLOCKED'],
  ];

  it.each(cases)('%s should move %s to %s', async (method, from, to) => {
    const setStatus = vi.fn(async () => sender({ status: to }));
    const { service } = setup({ findById: vi.fn(async () => sender({ status: from })), setStatus });

    await expect(service[method](ctx, ID)).resolves.toEqual(sender({ status: to }));
    expect(setStatus).toHaveBeenCalledWith(ctx, ID, from, to);
  });

  it.each([
    ['pause' as const, 'PAUSED' as const],
    ['pause' as const, 'BLOCKED' as const],
    ['activate' as const, 'ACTIVE' as const],
    ['block' as const, 'BLOCKED' as const],
  ])('%s should refuse a sender in %s', async (method, from) => {
    const { service, repo } = setup({ findById: vi.fn(async () => sender({ status: from })) });

    await expect(service[method](ctx, ID)).rejects.toMatchObject({
      code: ErrorCode.INVALID_STATE_TRANSITION,
    });
    expect(repo.setStatus).not.toHaveBeenCalled();
  });

  it("should clear the sender's breaker and throttle on activate", async () => {
    const { service, redis } = setup({
      findById: vi.fn(async () => sender({ status: 'BLOCKED' })),
      setStatus: vi.fn(async () => sender({ status: 'ACTIVE' })),
    });

    await service.activate(ctx, ID);

    expect(redis.del).toHaveBeenCalledWith(
      `notification:breaker:sender:${ID}`,
      `notification:sender-throttle:${ID}`,
    );
  });

  it('should clear nothing when activate is refused', async () => {
    const { service, redis } = setup({ findById: vi.fn(async () => sender({ status: 'ACTIVE' })) });

    await expect(service.activate(ctx, ID)).rejects.toMatchObject({
      code: ErrorCode.INVALID_STATE_TRANSITION,
    });
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('should answer INVALID_STATE_TRANSITION when the status changed meanwhile', async () => {
    const { service } = setup({
      findById: vi.fn(async () => sender({ status: 'ACTIVE' })),
      setStatus: vi.fn(async () => null),
    });

    await expect(service.pause(ctx, ID)).rejects.toMatchObject({
      code: ErrorCode.INVALID_STATE_TRANSITION,
    });
  });
});

describe('AdminMessagingService.delete', () => {
  it('should answer MESSAGING_SENDER_NOT_FOUND when nothing was deleted', async () => {
    const { service } = setup({ delete: vi.fn(async () => false) });

    await expect(service.delete(ctx, ID)).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_SENDER_NOT_FOUND,
    });
  });
});

describe('AdminMessagingService.smsUsage', () => {
  it("should return the repository's rows for the month as they are", async () => {
    const rows = [
      { tenantId: null, type: 'IMPERSONATION_OTP', sentCount: 2 },
      { tenantId: TENANT, type: 'FEE_REMINDER', sentCount: 5 },
    ];
    const smsUsage = vi.fn(async () => rows);
    const { service } = setup({ smsUsage });

    await expect(service.smsUsage(ctx, '2032-03')).resolves.toEqual(rows);
    expect(smsUsage).toHaveBeenCalledWith(ctx, '2032-03');
  });
});

describe('AdminMessagingService.findNumbers (#677)', () => {
  const OTHER = '900000000000778';

  it('should return the numbers of the granted accounts, marking one already registered', async () => {
    const registeredNumberIds = vi.fn(async () => new Set<string>(['pn-1']));
    const { service, accounts } = setup({ registeredNumberIds });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).resolves.toEqual([
      {
        providerAccountId: ACCOUNT,
        accountName: 'Campus alerts',
        providerNumberId: 'pn-1',
        displayNumber: '+919876543210',
        verifiedName: 'Campus',
        alreadyRegistered: true,
      },
    ]);
    expect(accounts.grantedAccounts).toHaveBeenCalledWith(TOKEN);
    expect(registeredNumberIds).toHaveBeenCalledWith(ctx, ['pn-1']);
  });

  it('should ask only the given account and skip self-inspection', async () => {
    const { service, accounts } = setup({
      registeredNumberIds: vi.fn(async () => new Set<string>()),
    });

    await service.findNumbers(ctx, { accessToken: TOKEN, providerAccountId: OTHER });

    expect(accounts.grantedAccounts).not.toHaveBeenCalled();
    expect(accounts.accountNumbers).toHaveBeenCalledWith(OTHER, TOKEN);
  });

  it('should answer MESSAGING_ACCOUNT_ID_NEEDED when self-inspection names no account', async () => {
    const { service } = setup({}, 'ok', {
      grantedAccounts: vi.fn(async () => ({ kind: 'unknown' as const })),
    });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_ACCOUNT_ID_NEEDED,
    });
  });

  it('should leave out an account whose templates the token may not list', async () => {
    const { service } = setup({ registeredNumberIds: vi.fn(async () => new Set<string>()) }, 'ok', {
      grantedAccounts: vi.fn(async () => ({
        kind: 'ok' as const,
        accountIds: [OTHER, ACCOUNT],
      })),
      accountNumbers: vi.fn(async (id: string) =>
        id === OTHER ? { kind: 'denied' as const } : NUMBERS,
      ),
    });

    const found = await service.findNumbers(ctx, { accessToken: TOKEN });

    expect(found.map((c) => c.providerAccountId)).toEqual([ACCOUNT]);
  });

  it('should refuse with the reason when no granted account may be used', async () => {
    const { service } = setup({}, 'ok', {
      accountNumbers: vi.fn(async () => ({ kind: 'denied' as const })),
    });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES,
    });
  });

  it.each([
    ['whatsapp_business_management', ['whatsapp_business_messaging']],
    ['whatsapp_business_messaging', ['whatsapp_business_management']],
  ])('should name %s when the token lacks it', async (missing, granted) => {
    const { service, accounts } = setup({}, 'ok', {
      permissions: vi.fn(async () => ({ kind: 'ok' as const, granted: new Set(granted) })),
    });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_TOKEN_MISSING_PERMISSION,
      details: { missingPermission: missing },
    });
    expect(accounts.accountNumbers).not.toHaveBeenCalled();
  });

  it('should go on when the provider will not list the permissions', async () => {
    const { service } = setup({ registeredNumberIds: vi.fn(async () => new Set<string>()) }, 'ok', {
      permissions: vi.fn(async () => ({ kind: 'unknown' as const })),
    });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).resolves.toHaveLength(1);
  });

  it('should refuse an invalid token before asking anything else', async () => {
    const { service, accounts } = setup({}, 'ok', {
      permissions: vi.fn(async () => ({ kind: 'invalid_token' as const })),
    });

    await expect(service.findNumbers(ctx, { accessToken: TOKEN })).rejects.toMatchObject({
      code: ErrorCode.MESSAGING_TOKEN_INVALID,
    });
    expect(accounts.grantedAccounts).not.toHaveBeenCalled();
  });

  it('should keep the token out of every refusal message', async () => {
    const { service } = setup({}, 'ok', {
      accountNumbers: vi.fn(async () => ({ kind: 'not_found' as const })),
    });

    const error = await service.findNumbers(ctx, { accessToken: TOKEN }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: ErrorCode.MESSAGING_ACCOUNT_NOT_FOUND });
    expect(JSON.stringify(error)).not.toContain(TOKEN);
    expect(String(error)).not.toContain(TOKEN);
  });
});

describe('AdminMessagingService.register number check (#677)', () => {
  it("should refuse a number that is not the account's and store nothing", async () => {
    const { service, repo, eventBus } = setup();

    await expect(
      service.register(ctx, { ...input, providerNumberId: 'pn-elsewhere' }),
    ).rejects.toMatchObject({ code: ErrorCode.MESSAGING_NUMBER_NOT_IN_ACCOUNT });
    expect(repo.register).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });
});

describe('AdminMessagingService: the account found from the number (#681)', () => {
  const found = () => vi.fn(async () => ({ kind: 'ok' as const, providerAccountId: ACCOUNT }));

  it("should list the numbers of the given number's account without self-inspection", async () => {
    const accountOfNumber = found();
    const { service, accounts } = setup(
      { registeredNumberIds: vi.fn(async () => new Set<string>()) },
      'ok',
      { accountOfNumber },
    );

    const candidates = await service.findNumbers(ctx, {
      accessToken: TOKEN,
      providerNumberId: '700000000000001',
    });

    expect(accountOfNumber).toHaveBeenCalledWith('700000000000001', TOKEN);
    expect(accounts.grantedAccounts).not.toHaveBeenCalled();
    expect(accounts.accountNumbers).toHaveBeenCalledWith(ACCOUNT, TOKEN);
    expect(candidates.map((c) => c.providerAccountId)).toEqual([ACCOUNT]);
  });

  it('should let a given account id win over a given number id', async () => {
    const accountOfNumber = found();
    const { service, accounts } = setup(
      { registeredNumberIds: vi.fn(async () => new Set<string>()) },
      'ok',
      { accountOfNumber },
    );

    await service.findNumbers(ctx, {
      accessToken: TOKEN,
      providerAccountId: '900000000000888',
      providerNumberId: '700000000000001',
    });

    expect(accountOfNumber).not.toHaveBeenCalled();
    expect(accounts.accountNumbers).toHaveBeenCalledWith('900000000000888', TOKEN);
  });

  it.each([
    ['not_found', ErrorCode.MESSAGING_NUMBER_NOT_FOUND],
    ['denied', ErrorCode.MESSAGING_NUMBER_NOT_FOUND],
    ['no_account', ErrorCode.MESSAGING_ACCOUNT_ID_NEEDED],
    ['invalid_token', ErrorCode.MESSAGING_TOKEN_INVALID],
    ['unreachable', ErrorCode.MESSAGING_PROVIDER_UNREACHABLE],
  ] as const)('should answer %s from the number lookup as %s', async (kind, code) => {
    const { service, accounts } = setup({}, 'ok', {
      accountOfNumber: vi.fn(async () => ({ kind })),
    });

    await expect(
      service.findNumbers(ctx, { accessToken: TOKEN, providerNumberId: '700000000000001' }),
    ).rejects.toMatchObject({ code });
    expect(accounts.accountNumbers).not.toHaveBeenCalled();
  });

  it('should register with the account the provider names when none is given', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const accountOfNumber = found();
    const { service, eventBus } = setup({ register }, 'ok', { accountOfNumber });

    await service.register(ctx, { ...input, providerAccountId: null });

    expect(accountOfNumber).toHaveBeenCalledWith('pn-1', TOKEN);
    expect(register).toHaveBeenCalledWith(ctx, {
      tenantId: TENANT,
      providerNumberId: 'pn-1',
      providerAccountId: ACCOUNT,
      displayNumber: '+919876543210',
      accessTokenEncrypted: CIPHERTEXT,
      dailyCap: 100,
      instituteDailyCap: null,
    });
    expect(eventBus.emit).toHaveBeenCalledWith('NOTIFICATION.whatsapp_templates.sync_requested', {
      providerAccountId: ACCOUNT,
      tenantId: null,
    });
  });

  it('should not ask for the number account when the account id is given', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const accountOfNumber = found();
    const { service } = setup({ register }, 'ok', { accountOfNumber });

    await service.register(ctx, input);

    expect(accountOfNumber).not.toHaveBeenCalled();
  });

  it('should store nothing when the number is not one the token can see', async () => {
    const { service, repo, eventBus } = setup({}, 'ok', {
      accountOfNumber: vi.fn(async () => ({ kind: 'not_found' as const })),
    });

    const error = await service
      .register(ctx, { ...input, providerAccountId: undefined })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: ErrorCode.MESSAGING_NUMBER_NOT_FOUND });
    expect(String(error)).not.toContain(TOKEN);
    expect(repo.register).not.toHaveBeenCalled();
    expect(eventBus.emit).not.toHaveBeenCalled();
  });
});

describe('AdminMessagingService.register: values read from the provider (#681)', () => {
  const storedWith = (overrides: { displayNumber?: string; dailyCap?: number }) => ({
    tenantId: TENANT,
    providerNumberId: 'pn-1',
    providerAccountId: ACCOUNT,
    displayNumber: '+919876543210',
    accessTokenEncrypted: CIPHERTEXT,
    dailyCap: 100,
    instituteDailyCap: null,
    ...overrides,
  });

  it('should store the number as the provider shows it when none is given', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const { service } = setup({ register });

    await service.register(ctx, { ...input, displayNumber: null });

    expect(register).toHaveBeenCalledWith(ctx, storedWith({ displayNumber: '+919876543210' }));
  });

  it('should refuse a given number that is not the one the provider shows', async () => {
    const { service, repo } = setup();

    await expect(
      service.register(ctx, { ...input, displayNumber: '+919800000001' }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(repo.register).not.toHaveBeenCalled();
  });

  it("should take the provider's messaging limit as the daily cap when none is given", async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const messagingLimit = vi.fn(async () => 1000);
    const { service } = setup({ register }, 'ok', { messagingLimit });

    await service.register(ctx, { ...input, dailyCap: null });

    expect(messagingLimit).toHaveBeenCalledWith('pn-1', TOKEN);
    expect(register).toHaveBeenCalledWith(ctx, storedWith({ dailyCap: 1000 }));
  });

  it(`should fall back to ${DEFAULT_DAILY_CAP} a day when the provider does not say`, async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const { service } = setup({ register }, 'ok', { messagingLimit: vi.fn(async () => null) });

    await service.register(ctx, { ...input, dailyCap: undefined });

    expect(register).toHaveBeenCalledWith(ctx, storedWith({ dailyCap: DEFAULT_DAILY_CAP }));
  });

  it('should not ask for the limit when a daily cap is given', async () => {
    const register = vi.fn(async () => ({ kind: 'ok' as const, sender: sender() }));
    const messagingLimit = vi.fn(async () => 1000);
    const { service } = setup({ register }, 'ok', { messagingLimit });

    await service.register(ctx, input);

    expect(messagingLimit).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledWith(ctx, storedWith({ dailyCap: 100 }));
  });
});
