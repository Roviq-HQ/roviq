/**
 * Finding the numbers an access token may send from (#677), with the WhatsApp provider stood in
 * for at the HTTP boundary: the provider client is the real one, its `request` the fake.
 */
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { ConfigService } from '@nestjs/config';
import { AuditEmitter } from '@roviq/audit';
import { REDIS_CLIENT } from '@roviq/redis';
import { createListedLogger, requestLoggerParams } from '@roviq/telemetry';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { Logger, PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';
import { RATE_LIMIT_BUCKETS, RATE_LIMITS } from '../../../common/rate-limit/rate-limit.buckets.ts';
import { WhatsAppProviderClient } from '../whatsapp-provider-client.ts';
import {
  emptyProviderState,
  FAKE_PROVIDER_BASE,
  type FakeAccount,
  type FakeToken,
  fakeWhatsAppProvider,
  MANAGEMENT,
  MESSAGING,
  PROVIDER_BODY_MARKER,
} from './fake-whatsapp-provider.ts';

const SUPERUSER_URL =
  process.env.DATABASE_URL_TEST_MIGRATE ?? 'postgresql://roviq:roviq_dev@localhost:5434/roviq_test';

const FIND = `mutation ($input: FindMessagingSenderNumbersInput!) {
  adminFindMessagingSenderNumbers(input: $input) {
    providerAccountId accountName providerNumberId displayNumber verifiedName alreadyRegistered
  } }`;
const REGISTER = `mutation ($input: RegisterMessagingSenderInput!) {
  adminRegisterMessagingSender(input: $input) { id providerNumberId } }`;

/** Small enough to reach in a test; every other bucket as in production. */
const PROVIDER_LIMIT = 40;

interface Candidate {
  providerAccountId: string;
  accountName: string | null;
  providerNumberId: string;
  displayNumber: string;
  verifiedName: string | null;
  alreadyRegistered: boolean;
}

const digits = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
/** Provider ids of this run: 15 digits, unlikely to meet another run's. */
const providerId = () => `9${digits(14)}`;

const state = emptyProviderState();
const provider = fakeWhatsAppProvider(state);

function account(numbers: number, templates: FakeAccount['templates'] = 'ok'): FakeAccount {
  return {
    name: `Spec account ${digits(4)}`,
    templates,
    numbers: Array.from({ length: numbers }, (_, i) => ({
      id: providerId(),
      display: `+91 98${digits(3)}-${digits(5)}`,
      ...(i === 0 && { verifiedName: 'Campus alerts' }),
    })),
  };
}

/** A token at the fake provider, with a value no other test uses. */
function token(spec: Omit<FakeToken, 'permissions'> & Partial<Pick<FakeToken, 'permissions'>>) {
  const value = `spec-find-token-${randomUUID()}`;
  state.tokens.set(value, { permissions: [MANAGEMENT, MESSAGING], ...spec });
  return value;
}

describe('adminFindMessagingSenderNumbers (integration)', () => {
  let result: IntegrationAppResult;
  let superPool: pg.Pool;
  let institute: TestInstitute;
  let reseller: TestReseller;
  let adminToken: string;
  let supportToken: string;
  let instituteToken: string;
  let resellerToken: string;
  const lines: string[] = [];
  const senderIds: string[] = [];
  const extraInstitutes: TestInstitute[] = [];
  const tokensUsed: string[] = [];

  const find = (input: Record<string, unknown>, as = adminToken) => {
    if (typeof input.accessToken === 'string') tokensUsed.push(input.accessToken);
    return gqlRequest<{ adminFindMessagingSenderNumbers: Candidate[] }>(result.httpServer, {
      query: FIND,
      variables: { input },
      token: as,
    });
  };
  const code = (res: { errors?: { extensions?: Record<string, unknown> }[] }) =>
    res.errors?.[0]?.extensions?.code;

  beforeAll(async () => {
    superPool = new pg.Pool({ connectionString: SUPERUSER_URL, max: 2 });
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        {
          provide: WhatsAppProviderClient,
          useValue: new WhatsAppProviderClient(
            new ConfigService({ WHATSAPP_API_BASE_URL: FAKE_PROVIDER_BASE }),
            provider.request,
          ),
        },
        { provide: REDIS_CLIENT, useValue: createInMemoryRedis() },
        {
          provide: RATE_LIMITS,
          useValue: {
            ...RATE_LIMIT_BUCKETS,
            messagingProvider: { limit: PROVIDER_LIMIT, windowSeconds: 60 },
          },
        },
        {
          provide: PARAMS_PROVIDER_TOKEN,
          useValue: requestLoggerParams(createListedLogger({ level: 'trace' }, stream), false),
        },
      ],
    });
    result.app.useLogger(result.app.get(Logger));
    institute = await createTestInstitute(result.db);
    reseller = await createTestReseller(result.db);
    adminToken = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    supportToken = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_SUPPORT,
    });
    instituteToken = createInstituteToken({
      sub: institute.userId,
      tenantId: institute.tenantId,
      membershipId: institute.membershipId,
      roleId: institute.roleId,
    });
    resellerToken = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
  });

  afterAll(async () => {
    if (superPool && senderIds.length > 0) {
      await superPool.query('DELETE FROM messaging_senders WHERE id = ANY($1::uuid[])', [
        senderIds,
      ]);
    }
    if (institute) await cleanupTestInstitute(result.db, institute);
    for (const extra of extraInstitutes) await cleanupTestInstitute(result.db, extra);
    if (reseller) await cleanupTestReseller(result.db, reseller);
    await result?.close();
    await superPool?.end();
  });

  it('should return both numbers of the one account a token is granted', async () => {
    const id = providerId();
    const granted = account(2);
    const value = token({ inspect: [id], accounts: { [id]: granted } });

    const res = await find({ accessToken: value });

    expect(res.errors).toBeUndefined();
    const [first, second] = granted.numbers;
    expect(res.data?.adminFindMessagingSenderNumbers).toEqual([
      {
        providerAccountId: id,
        accountName: granted.name,
        providerNumberId: first?.id,
        displayNumber: `+${first?.display.replace(/\D/g, '')}`,
        verifiedName: 'Campus alerts',
        alreadyRegistered: false,
      },
      {
        providerAccountId: id,
        accountName: granted.name,
        providerNumberId: second?.id,
        displayNumber: `+${second?.display.replace(/\D/g, '')}`,
        verifiedName: null,
        alreadyRegistered: false,
      },
    ]);
  });

  it('should leave out an account whose templates the token may not list', async () => {
    const usable = providerId();
    const denied = providerId();
    const value = token({
      inspect: [denied, usable],
      accounts: { [usable]: account(1), [denied]: account(1, 'denied') },
    });

    const res = await find({ accessToken: value });

    expect(res.errors).toBeUndefined();
    expect(res.data?.adminFindMessagingSenderNumbers.map((c) => c.providerAccountId)).toEqual([
      usable,
    ]);
  });

  it('should ask for the account id when self-inspection is refused, and find with it', async () => {
    const id = providerId();
    const value = token({ inspect: 'refused', accounts: { [id]: account(1) } });

    expect(code(await find({ accessToken: value }))).toBe('MESSAGING_ACCOUNT_ID_NEEDED');

    const res = await find({ accessToken: value, providerAccountId: id });
    expect(res.errors).toBeUndefined();
    expect(res.data?.adminFindMessagingSenderNumbers.map((c) => c.providerAccountId)).toEqual([id]);
  });

  it('should mark a number a live sender already sends from', async () => {
    const id = providerId();
    const granted = account(2);
    const value = token({ inspect: [id], accounts: { [id]: granted } });
    const [taken] = granted.numbers;
    if (!taken) throw new Error('fixture');
    const registered = await gqlRequest<{ adminRegisterMessagingSender: { id: string } }>(
      result.httpServer,
      {
        query: REGISTER,
        token: adminToken,
        variables: {
          input: {
            tenantId: institute.tenantId,
            providerNumberId: taken.id,
            providerAccountId: id,
            displayNumber: `+${taken.display.replace(/\D/g, '')}`,
            accessToken: value,
            dailyCap: 10,
          },
        },
      },
    );
    expect(registered.errors).toBeUndefined();
    const senderId = registered.data?.adminRegisterMessagingSender.id;
    if (senderId) senderIds.push(senderId);

    const res = await find({ accessToken: value });

    expect(
      res.data?.adminFindMessagingSenderNumbers.map((c) => [
        c.providerNumberId,
        c.alreadyRegistered,
      ]),
    ).toEqual([
      [taken.id, true],
      [granted.numbers[1]?.id, false],
    ]);
  });

  it("should refuse to register a number that is not the account's, and store nothing", async () => {
    const id = providerId();
    const other = providerId();
    const accounts = { [id]: account(1), [other]: account(1) };
    const value = token({ inspect: [id, other], accounts });
    const elsewhere = accounts[other]?.numbers[0]?.id;

    const res = await gqlRequest(result.httpServer, {
      query: REGISTER,
      token: adminToken,
      variables: {
        input: {
          tenantId: institute.tenantId,
          providerNumberId: elsewhere,
          providerAccountId: id,
          displayNumber: '+919800000077',
          accessToken: value,
          dailyCap: 10,
        },
      },
    });

    expect(code(res)).toBe('MESSAGING_NUMBER_NOT_IN_ACCOUNT');
    const { rows } = await superPool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM messaging_senders WHERE provider_number_id = $1',
      [elsewhere],
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  describe('the account found from a number id (#681)', () => {
    it('should list the numbers of the account a given number belongs to', async () => {
      const id = providerId();
      const granted = account(2);
      const value = token({ inspect: 'refused', accounts: { [id]: granted } });
      const [first] = granted.numbers;
      if (!first) throw new Error('fixture');

      const res = await find({ accessToken: value, providerNumberId: first.id });

      expect(res.errors).toBeUndefined();
      expect(
        res.data?.adminFindMessagingSenderNumbers.map((c) => [
          c.providerAccountId,
          c.providerNumberId,
        ]),
      ).toEqual(granted.numbers.map((n) => [id, n.id]));
    });

    it('should answer MESSAGING_NUMBER_NOT_FOUND for an id that is not a number of the token', async () => {
      const id = providerId();
      const value = token({ inspect: 'refused', accounts: { [id]: account(1) } });

      // The account's own id, and an id nothing has.
      expect(code(await find({ accessToken: value, providerNumberId: id }))).toBe(
        'MESSAGING_NUMBER_NOT_FOUND',
      );
      expect(code(await find({ accessToken: value, providerNumberId: providerId() }))).toBe(
        'MESSAGING_NUMBER_NOT_FOUND',
      );
    });

    it('should ask for the account id when the provider names no account for the number', async () => {
      const id = providerId();
      const granted = account(1);
      const [only] = granted.numbers;
      if (!only) throw new Error('fixture');
      only.healthWithoutAccount = true;
      const value = token({ inspect: 'refused', accounts: { [id]: granted } });

      expect(code(await find({ accessToken: value, providerNumberId: only.id }))).toBe(
        'MESSAGING_ACCOUNT_ID_NEEDED',
      );
    });

    it('should refuse a number id that is not digits before calling the provider', async () => {
      const before = provider.seen.length;
      const res = await find({
        accessToken: token({ inspect: [], accounts: {} }),
        providerNumberId: '+91 98',
      });
      expect(code(res)).toBe('VALIDATION_FAILED');
      expect(provider.seen.length).toBe(before);
    });

    it('should register from the token and the number id alone', async () => {
      const id = providerId();
      const granted = account(1);
      const value = token({ inspect: 'refused', accounts: { [id]: granted } });
      const [only] = granted.numbers;
      if (!only) throw new Error('fixture');
      only.limitTier = 'TIER_1K';
      const own = await createTestInstitute(result.db);
      extraInstitutes.push(own);

      const res = await gqlRequest<{ adminRegisterMessagingSender: { id: string } }>(
        result.httpServer,
        {
          query: REGISTER,
          token: adminToken,
          variables: {
            input: {
              tenantId: own.tenantId,
              providerNumberId: only.id,
              accessToken: value,
            },
          },
        },
      );

      expect(res.errors).toBeUndefined();
      const senderId = res.data?.adminRegisterMessagingSender.id;
      if (senderId) senderIds.push(senderId);
      const { rows } = await superPool.query(
        `SELECT provider_account_id, display_number, daily_cap
           FROM messaging_senders WHERE provider_number_id = $1`,
        [only.id],
      );
      expect(rows).toEqual([
        {
          provider_account_id: id,
          display_number: `+${only.display.replace(/\D/g, '')}`,
          daily_cap: 1000,
        },
      ]);
    });

    it('should fall back to 250 a day and refuse a display number that is not the provider one', async () => {
      const id = providerId();
      const granted = account(1);
      const value = token({ inspect: 'refused', accounts: { [id]: granted } });
      const [only] = granted.numbers;
      if (!only) throw new Error('fixture');
      const own = await createTestInstitute(result.db);
      extraInstitutes.push(own);
      const input = { tenantId: own.tenantId, providerNumberId: only.id, accessToken: value };

      const wrong = await gqlRequest(result.httpServer, {
        query: REGISTER,
        token: adminToken,
        variables: { input: { ...input, displayNumber: '+919800000079' } },
      });
      expect(code(wrong)).toBe('VALIDATION_FAILED');

      const res = await gqlRequest<{ adminRegisterMessagingSender: { id: string } }>(
        result.httpServer,
        { query: REGISTER, token: adminToken, variables: { input } },
      );
      expect(res.errors).toBeUndefined();
      const senderId = res.data?.adminRegisterMessagingSender.id;
      if (senderId) senderIds.push(senderId);
      const { rows } = await superPool.query(
        'SELECT daily_cap FROM messaging_senders WHERE provider_number_id = $1',
        [only.id],
      );
      expect(rows).toEqual([{ daily_cap: 250 }]);
    });

    it('should store nothing when no account is given and the number is not one of the token', async () => {
      const unknown = providerId();
      const value = token({ inspect: 'refused', accounts: { [providerId()]: account(1) } });

      const res = await gqlRequest(result.httpServer, {
        query: REGISTER,
        token: adminToken,
        variables: {
          input: {
            tenantId: institute.tenantId,
            providerNumberId: unknown,
            displayNumber: '+919800000078',
            accessToken: value,
            dailyCap: 10,
          },
        },
      });

      expect(code(res)).toBe('MESSAGING_NUMBER_NOT_FOUND');
      const { rows } = await superPool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM messaging_senders WHERE provider_number_id = $1',
        [unknown],
      );
      expect(rows).toEqual([{ n: 0 }]);
    });
  });

  describe('refusals, each from the provider answer that causes it', () => {
    it('should answer MESSAGING_TOKEN_INVALID for a token the provider does not accept', async () => {
      expect(code(await find({ accessToken: `spec-unknown-${randomUUID()}` }))).toBe(
        'MESSAGING_TOKEN_INVALID',
      );
    });

    it.each([
      [MANAGEMENT, [MESSAGING]],
      [MESSAGING, [MANAGEMENT]],
    ])('should answer MESSAGING_TOKEN_MISSING_PERMISSION naming %s', async (missing, granted) => {
      const id = providerId();
      const value = token({ permissions: granted, inspect: [id], accounts: { [id]: account(1) } });

      const res = await find({ accessToken: value });

      expect(res.errors?.[0]?.extensions).toMatchObject({
        code: 'MESSAGING_TOKEN_MISSING_PERMISSION',
        missingPermission: missing,
      });
    });

    it('should answer MESSAGING_ACCOUNT_NOT_FOUND for a business id', async () => {
      const business = providerId();
      state.businessIds.add(business);
      const id = providerId();
      const value = token({ inspect: [id], accounts: { [id]: account(1) } });

      expect(code(await find({ accessToken: value, providerAccountId: business }))).toBe(
        'MESSAGING_ACCOUNT_NOT_FOUND',
      );
    });

    it('should answer MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES for an account it may not manage', async () => {
      const id = providerId();
      const value = token({ inspect: [id], accounts: { [id]: account(1, 'denied') } });

      expect(code(await find({ accessToken: value, providerAccountId: id }))).toBe(
        'MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES',
      );
    });

    it('should answer MESSAGING_PROVIDER_UNREACHABLE when the provider does not answer', async () => {
      expect(code(await find({ accessToken: `${state.downPrefix}${randomUUID()}` }))).toBe(
        'MESSAGING_PROVIDER_UNREACHABLE',
      );
    });

    it('should refuse an account id that is not digits before calling the provider', async () => {
      const before = provider.seen.length;
      expect(code(await find({ accessToken: 'spec-any', providerAccountId: '../me' }))).toBe(
        'VALIDATION_FAILED',
      );
      expect(provider.seen.length).toBe(before);
    });
  });

  describe('who may call', () => {
    const input = () => ({ accessToken: `spec-unknown-${randomUUID()}` });

    it('should refuse an institute and a reseller token without calling the provider', async () => {
      const before = provider.seen.length;
      expect(code(await find(input(), instituteToken))).toBe('FORBIDDEN');
      expect(code(await find(input(), resellerToken))).toBe('FORBIDDEN');
      expect(provider.seen.length).toBe(before);
    });

    it('should refuse a platform role without the ability to register senders', async () => {
      const before = provider.seen.length;
      expect(code(await find(input(), supportToken))).toBe('FORBIDDEN');
      expect(provider.seen.length).toBe(before);
    });
  });

  it('should keep the token and every provider body out of logs, audit and errors', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
    const id = providerId();
    const value = token({ inspect: [id], accounts: { [id]: account(1, 'denied') } });

    const res = await find({ accessToken: value, providerAccountId: id });
    expect(code(res)).toBe('MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES');
    const answered = JSON.stringify(res);
    expect(answered).not.toContain(value);
    expect(answered).not.toContain(PROVIDER_BODY_MARKER);

    await vi.waitFor(() =>
      expect(emit.mock.calls.map(([payload]) => payload.action)).toContain(
        'adminFindMessagingSenderNumbers',
      ),
    );
    const audited = emit.mock.calls
      .map(([payload]) => payload)
      .find((p) => p.action === 'adminFindMessagingSenderNumbers');
    expect(audited?.metadata?.input).toEqual({
      input: { accessToken: '[REDACTED]', providerAccountId: id },
    });

    const logged = lines.join('\n');
    const emitted = JSON.stringify(emit.mock.calls);
    for (const used of tokensUsed) {
      expect(logged).not.toContain(used);
      expect(emitted).not.toContain(used);
    }
    expect(logged).not.toContain(PROVIDER_BODY_MARKER);
    expect(logged).not.toContain(FAKE_PROVIDER_BASE);

    const { rows } = await superPool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_logs
        WHERE coalesce(metadata::text, '') LIKE ANY($1::text[])
           OR coalesce(changes::text, '') LIKE ANY($1::text[])`,
      [tokensUsed.map((t) => `%${t}%`)],
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  // Last: it spends the bucket.
  it('should refuse calls over the messagingProvider limit without calling the provider', async () => {
    let refusedAt = -1;
    for (let attempt = 0; attempt <= PROVIDER_LIMIT; attempt += 1) {
      const res = await find({ accessToken: `spec-unknown-${randomUUID()}` });
      if (code(res) === 'TOO_MANY_REQUESTS') {
        refusedAt = attempt;
        break;
      }
      expect(code(res)).toBe('MESSAGING_TOKEN_INVALID');
    }
    expect(refusedAt).toBeGreaterThanOrEqual(0);

    const before = provider.seen.length;
    expect(code(await find({ accessToken: `spec-unknown-${randomUUID()}` }))).toBe(
      'TOO_MANY_REQUESTS',
    );
    expect(provider.seen.length).toBe(before);
  });
});
