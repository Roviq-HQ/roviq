import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { AuditEmitter } from '@roviq/audit';
import { MessagingTokenCipher } from '@roviq/crypto';
import { mkAdminCtx } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  holdPlatformSenderLock,
  type IntegrationAppResult,
  PLATFORM_SENDER_LOCK_WAIT_MS,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import type { Redis } from 'ioredis';
import pg from 'pg';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { AppModule } from '../../../app/app.module.ts';
import { runSenderApply, SENDER_APPLY_ORIGIN } from '../../../cli/sender-apply.runner.ts';
import { AdminMessagingService } from '../admin-messaging.service.ts';
import { WhatsAppProviderClient } from '../whatsapp-provider-client.ts';
import {
  emptyProviderState,
  FAKE_PROVIDER_BASE,
  type FakeNumber,
  fakeWhatsAppProvider,
  MANAGEMENT,
  MESSAGING,
} from './fake-whatsapp-provider.ts';

/** The provider account every sender here belongs to, at a stand-in provider. */
const SPEC_ACCOUNT = '900000000000335';
/** Provider number ids are digits; this run's all start with this. */
const NUMBER_PREFIX = `77${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
/** Every number this spec makes up belongs to every account of the spec. */
const specNumbers: FakeNumber[] = [];
/** The accounts every token of the spec is granted; a test may add its own. */
const specAccounts: string[] = [SPEC_ACCOUNT];

/**
 * Answers like the provider: a token starting `refused-` may not manage templates, one starting
 * `down-` is not answered, any other is granted the spec's accounts.
 */
const providerState = emptyProviderState();
providerState.resolveToken = (token) => ({
  permissions: [MANAGEMENT, MESSAGING],
  inspect: [...specAccounts],
  accounts: Object.fromEntries(
    specAccounts.map((id) => [
      id,
      {
        name: 'Spec account',
        templates: token.startsWith('refused-') ? ('denied' as const) : ('ok' as const),
        numbers: specNumbers,
      },
    ]),
  ),
});
const provider = fakeWhatsAppProvider(providerState);

const SUPERUSER_URL =
  process.env.DATABASE_URL_TEST_MIGRATE ?? 'postgresql://roviq:roviq_dev@localhost:5434/roviq_test';

const SENDER_FIELDS =
  'id scope tenantId providerNumberId displayNumber status dailyCap instituteDailyCap messagesPerSecond createdAt updatedAt';

const LIST = `query { adminMessagingSenders { ${SENDER_FIELDS} } }`;
const REGISTER = `mutation ($input: RegisterMessagingSenderInput!) {
  adminRegisterMessagingSender(input: $input) { ${SENDER_FIELDS} } }`;
const UPDATE = `mutation ($id: ID!, $input: UpdateMessagingSenderInput!) {
  adminUpdateMessagingSender(id: $id, input: $input) { ${SENDER_FIELDS} } }`;
const ROTATE = `mutation ($id: ID!, $accessToken: String!) {
  adminRotateMessagingSenderToken(id: $id, accessToken: $accessToken) { ${SENDER_FIELDS} } }`;
const PAUSE = 'mutation ($id: ID!) { adminPauseMessagingSender(id: $id) { id status } }';
const ACTIVATE = 'mutation ($id: ID!) { adminActivateMessagingSender(id: $id) { id status } }';
const BLOCK = 'mutation ($id: ID!) { adminBlockMessagingSender(id: $id) { id status } }';
const DELETE = 'mutation ($id: ID!) { adminDeleteMessagingSender(id: $id) }';
const USAGE = `query ($month: String!) {
  adminWhatsAppUsage(month: $month) { tenantId templateCategory sentCount } }`;
const SMS_USAGE = `query ($month: String!) {
  adminSmsUsage(month: $month) { tenantId type sentCount } }`;

interface SenderView {
  id: string;
  scope: string;
  tenantId: string | null;
  providerNumberId: string;
  displayNumber: string;
  status: string;
  dailyCap: number;
  instituteDailyCap: number | null;
  messagesPerSecond: number;
}

interface SmsUsageRow {
  tenantId: string | null;
  type: string;
  sentCount: number;
}

interface UsageRow {
  tenantId: string | null;
  templateCategory: string | null;
  sentCount: number;
}

describe('admin messaging senders (integration)', () => {
  let result: IntegrationAppResult;
  let emit: MockInstance<EventBusService['emit']>;
  let superPool: pg.Pool;
  let releaseLock: () => Promise<void>;
  let cipher: MessagingTokenCipher;
  let instA: TestInstitute;
  let instB: TestInstitute;
  let reseller: TestReseller;
  let adminToken: string;
  let supportToken: string;
  let instituteToken: string;
  let resellerToken: string;
  const createdSenderIds = new Set<string>();
  const createdDeliveryIds: string[] = [];
  let numberSeq = 0;

  const providerNumber = () => {
    numberSeq += 1;
    const id = `${NUMBER_PREFIX}${String(numberSeq).padStart(4, '0')}`;
    specNumbers.push({ id, display: '+919800000000' });
    return id;
  };
  const newToken = () => `spec-token-${randomUUID()}`;

  const gql = <T>(query: string, token: string, variables?: Record<string, unknown>) =>
    gqlRequest<T>(result.httpServer, { query, token, variables });

  const code = (res: { errors?: { extensions?: Record<string, unknown> }[] }) =>
    res.errors?.[0]?.extensions?.code;

  /** The provider shows a number as the test registers it: a given number must be that one. */
  const showAs = (providerNumberId: unknown, displayNumber: unknown) => {
    const number = specNumbers.find((n) => n.id === providerNumberId);
    if (number && typeof displayNumber === 'string' && /^\+\d+$/.test(displayNumber)) {
      number.display = displayNumber;
    }
  };
  const register = async (input: Record<string, unknown>, token = adminToken) => {
    showAs(input.providerNumberId, input.displayNumber);
    const res = await gql<{ adminRegisterMessagingSender: SenderView }>(REGISTER, token, {
      input: { providerAccountId: SPEC_ACCOUNT, ...input },
    });
    const id = res.data?.adminRegisterMessagingSender.id;
    if (id) createdSenderIds.add(id);
    return res;
  };

  const registerOk = async (input: Record<string, unknown>) => {
    const res = await register(input);
    expect(res.errors).toBeUndefined();
    const sender = res.data?.adminRegisterMessagingSender;
    assert(sender);
    return sender;
  };

  const counts = async () => {
    const { rows } = await superPool.query<{ senders: number; secrets: number }>(
      // This spec's own numbers only: other specs register senders at the same time.
      `SELECT (SELECT count(*)::int FROM messaging_senders
                WHERE provider_number_id LIKE $1 || '%') AS senders,
              (SELECT count(*)::int FROM messaging_sender_secrets x
                 JOIN messaging_senders s ON s.id = x.sender_id
                WHERE s.provider_number_id LIKE $1 || '%') AS secrets`,
      [NUMBER_PREFIX],
    );
    const [row] = rows;
    assert(row);
    return row;
  };

  const storedSecret = async (senderId: string): Promise<Buffer | null> => {
    const { rows } = await superPool.query<{ access_token_encrypted: Buffer }>(
      'SELECT access_token_encrypted FROM messaging_sender_secrets WHERE sender_id = $1',
      [senderId],
    );
    return rows[0]?.access_token_encrypted ?? null;
  };

  const removeSenders = async (ids: string[]) => {
    if (ids.length === 0) return;
    await superPool.query('DELETE FROM messaging_senders WHERE id = ANY($1::uuid[])', [ids]);
    for (const id of ids) createdSenderIds.delete(id);
  };

  beforeAll(async () => {
    releaseLock = await holdPlatformSenderLock(SUPERUSER_URL);
    superPool = new pg.Pool({ connectionString: SUPERUSER_URL, max: 2 });

    const { rows: leftovers } = await superPool.query<{ id: string; provider_number_id: string }>(
      `SELECT id, provider_number_id FROM messaging_senders
       WHERE scope = 'platform' AND deleted_at IS NULL`,
    );
    if (leftovers.length > 0) {
      throw new Error(
        `A live platform messaging sender already exists (${leftovers
          .map((r) => `${r.id} / ${r.provider_number_id}`)
          .join(', ')}); a spec or the seed left it behind. Remove it before running this spec.`,
      );
    }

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
      ],
    });
    cipher = result.app.get(MessagingTokenCipher);
    instA = await createTestInstitute(result.db);
    instB = await createTestInstitute(result.db);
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
      sub: instA.userId,
      tenantId: instA.tenantId,
      membershipId: instA.membershipId,
      roleId: instA.roleId,
    });
    resellerToken = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
  }, PLATFORM_SENDER_LOCK_WAIT_MS);

  afterEach(async () => {
    // Every test starts without a live sender of this spec, so the one-per-scope indexes are free.
    await removeSenders([...createdSenderIds]);
  });

  afterAll(async () => {
    try {
      if (superPool) {
        if (createdDeliveryIds.length > 0) {
          await superPool.query('DELETE FROM notification_deliveries WHERE id = ANY($1::uuid[])', [
            createdDeliveryIds,
          ]);
        }
        await removeSenders([...createdSenderIds]);
      }
      if (instA) await cleanupTestInstitute(result.db, instA);
      if (instB) await cleanupTestInstitute(result.db, instB);
      if (reseller) await cleanupTestReseller(result.db, reseller);
      await result?.close();
      await superPool?.end();
    } finally {
      await releaseLock?.();
    }
  });

  describe('register and list', () => {
    it('should store the token encrypted and never return it', async () => {
      const platformToken = newToken();
      const instituteSecret = newToken();

      const platformRes = await register({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000001',
        accessToken: platformToken,
        dailyCap: 1000,
        instituteDailyCap: 50,
      });
      const instituteRes = await register({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000002',
        accessToken: instituteSecret,
        dailyCap: 200,
      });
      expect(platformRes.errors).toBeUndefined();
      expect(instituteRes.errors).toBeUndefined();
      const platform = platformRes.data?.adminRegisterMessagingSender;
      const own = instituteRes.data?.adminRegisterMessagingSender;
      assert(platform && own);
      expect(platform).toMatchObject({
        scope: 'platform',
        tenantId: null,
        status: 'ACTIVE',
        dailyCap: 1000,
        instituteDailyCap: 50,
      });
      expect(own).toMatchObject({
        scope: 'institute',
        tenantId: instA.tenantId,
        status: 'ACTIVE',
        dailyCap: 200,
        instituteDailyCap: null,
      });

      for (const [senderId, token] of [
        [platform.id, platformToken],
        [own.id, instituteSecret],
      ] as const) {
        const stored = await storedSecret(senderId);
        assert(stored);
        expect(cipher.decrypt(stored)).toBe(token);
        expect(stored.includes(Buffer.from(token, 'utf8'))).toBe(false);
      }

      const { rows: senderRows } = await superPool.query<{
        provider: string;
        channel: string;
        created_by: string;
        updated_by: string;
      }>('SELECT provider, channel, created_by, updated_by FROM messaging_senders WHERE id = $1', [
        own.id,
      ]);
      expect(senderRows).toEqual([
        {
          provider: 'whatsapp_cloud',
          channel: 'WHATSAPP',
          created_by: SEED_IDS.USER_ADMIN,
          updated_by: SEED_IDS.USER_ADMIN,
        },
      ]);

      const list = await gql<{ adminMessagingSenders: SenderView[] }>(LIST, adminToken);
      expect(list.errors).toBeUndefined();
      const senders = list.data?.adminMessagingSenders ?? [];
      expect(senders[0]?.id).toBe(platform.id);
      expect(senders.map((s) => s.id)).toContain(own.id);

      for (const body of [platformRes, instituteRes, list]) {
        const text = JSON.stringify(body);
        expect(text).not.toContain(platformToken);
        expect(text).not.toContain(instituteSecret);
      }
    });

    it('should expose no token field on the sender type', async () => {
      const res = await gql<{ __type: { fields: { name: string }[] } }>(
        '{ __type(name: "AdminMessagingSender") { fields { name } } }',
        adminToken,
      );
      expect(res.errors).toBeUndefined();
      const names = res.data?.__type.fields.map((f) => f.name) ?? [];
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => n.toLowerCase().includes('token'))).toEqual([]);
    });

    it('should keep the token out of every audit event and audit row', async () => {
      const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
      const first = newToken();
      const second = newToken();

      const sender = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000003',
        accessToken: first,
        dailyCap: 10,
      });
      const rotated = await gql(ROTATE, adminToken, { id: sender.id, accessToken: second });
      expect(rotated.errors).toBeUndefined();
      const updated = await gql(UPDATE, adminToken, { id: sender.id, input: { dailyCap: 11 } });
      expect(updated.errors).toBeUndefined();

      await vi.waitFor(() =>
        expect(emit.mock.calls.map(([payload]) => payload.action)).toContain(
          'adminUpdateMessagingSender',
        ),
      );
      // Both token mutations are audited, with the token replaced.
      const inputOf = (action: string) =>
        emit.mock.calls.map(([payload]) => payload).find((p) => p.action === action)?.metadata
          ?.input;
      expect(inputOf('adminRegisterMessagingSender')).toMatchObject({
        input: { accessToken: '[REDACTED]', dailyCap: 10 },
      });
      expect(inputOf('adminRotateMessagingSenderToken')).toEqual({
        id: sender.id,
        accessToken: '[REDACTED]',
      });
      const emitted = JSON.stringify(emit.mock.calls);
      expect(emitted).not.toContain(first);
      expect(emitted).not.toContain(second);

      const { rows } = await superPool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM audit_logs
         WHERE coalesce(metadata::text, '') LIKE '%' || $1 || '%'
            OR coalesce(metadata::text, '') LIKE '%' || $2 || '%'
            OR coalesce(changes::text, '') LIKE '%' || $1 || '%'
            OR coalesce(changes::text, '') LIKE '%' || $2 || '%'`,
        [first, second],
      );
      expect(rows).toEqual([{ n: 0 }]);
    });
  });

  describe('register refusals', () => {
    it('should refuse a second platform sender and write nothing', async () => {
      await registerOk({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000010',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const before = await counts();

      const res = await register({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000011',
        accessToken: newToken(),
        dailyCap: 10,
      });

      expect(code(res)).toBe('MESSAGING_SENDER_EXISTS');
      expect(await counts()).toEqual(before);
    });

    it('should refuse a second sender for the same institute', async () => {
      await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000012',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const before = await counts();

      const res = await register({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000013',
        accessToken: newToken(),
        dailyCap: 10,
      });

      expect(code(res)).toBe('MESSAGING_SENDER_EXISTS');
      expect(await counts()).toEqual(before);
    });

    it('should refuse a provider number already registered for another institute', async () => {
      const shared = providerNumber();
      await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: shared,
        displayNumber: '+919800000014',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const before = await counts();

      const res = await register({
        tenantId: instB.tenantId,
        providerNumberId: shared,
        displayNumber: '+919800000015',
        accessToken: newToken(),
        dailyCap: 10,
      });

      expect(code(res)).toBe('MESSAGING_SENDER_EXISTS');
      expect(await counts()).toEqual(before);
    });

    it('should refuse an unknown institute', async () => {
      const before = await counts();

      const res = await register({
        tenantId: randomUUID(),
        providerNumberId: providerNumber(),
        displayNumber: '+919800000016',
        accessToken: newToken(),
        dailyCap: 10,
      });

      expect(code(res)).toBe('INSTITUTE_NOT_FOUND');
      expect(await counts()).toEqual(before);
    });

    it.each([
      ['instituteDailyCap on an institute sender', { tenantId: 'A', instituteDailyCap: 5 }],
      ['a number without +', { displayNumber: '919800000017' }],
      ['a daily cap of 0', { dailyCap: 0 }],
      ['an empty token', { accessToken: '' }],
    ])('should refuse %s', async (_label, override) => {
      const before = await counts();
      const input: Record<string, unknown> = {
        providerNumberId: providerNumber(),
        displayNumber: '+919800000017',
        accessToken: newToken(),
        dailyCap: 10,
        ...override,
      };
      if (input.tenantId === 'A') input.tenantId = instA.tenantId;

      const res = await register(input);

      expect(code(res)).toBe('VALIDATION_FAILED');
      expect(await counts()).toEqual(before);
    });
  });

  describe('who may call', () => {
    const id = '00000000-0000-7000-a000-00000000dead';
    const registerInput = {
      providerNumberId: `${NUMBER_PREFIX}9999`,
      providerAccountId: SPEC_ACCOUNT,
      displayNumber: '+919800000020',
      accessToken: 'refused-token',
      dailyCap: 10,
    };
    const operations: [string, string, Record<string, unknown>][] = [
      ['adminMessagingSenders', LIST, {}],
      ['adminRegisterMessagingSender', REGISTER, { input: registerInput }],
      ['adminUpdateMessagingSender', UPDATE, { id, input: { dailyCap: 5 } }],
      ['adminRotateMessagingSenderToken', ROTATE, { id, accessToken: 'refused-token' }],
      ['adminPauseMessagingSender', PAUSE, { id }],
      ['adminActivateMessagingSender', ACTIVATE, { id }],
      ['adminBlockMessagingSender', BLOCK, { id }],
      ['adminDeleteMessagingSender', DELETE, { id }],
      ['adminWhatsAppUsage', USAGE, { month: '2031-10' }],
      ['adminSmsUsage', SMS_USAGE, { month: '2032-03' }],
    ];

    it.each(operations)('should refuse an institute token on %s', async (_name, query, vars) => {
      const before = await counts();
      expect(code(await gql(query, instituteToken, vars))).toBe('FORBIDDEN');
      expect(await counts()).toEqual(before);
    });

    it.each(operations)('should refuse a reseller token on %s', async (_name, query, vars) => {
      const before = await counts();
      expect(code(await gql(query, resellerToken, vars))).toBe('FORBIDDEN');
      expect(await counts()).toEqual(before);
    });

    it.each(operations.slice(1, 8))(
      'should refuse a platform role without the ability on %s',
      async (_name, query, vars) => {
        const before = await counts();
        expect(code(await gql(query, supportToken, vars))).toBe('FORBIDDEN');
        expect(await counts()).toEqual(before);
      },
    );

    it('should let a read-only platform role list senders and usage', async () => {
      expect((await gql(LIST, supportToken)).errors).toBeUndefined();
      expect((await gql(USAGE, supportToken, { month: '2031-10' })).errors).toBeUndefined();
      expect((await gql(SMS_USAGE, supportToken, { month: '2032-03' })).errors).toBeUndefined();
    });
  });

  describe('update, rotate, status and delete', () => {
    it('should update the number and caps, and refuse a share limit on an institute sender', async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000030',
        accessToken: newToken(),
        dailyCap: 10,
      });

      const res = await gql<{ adminUpdateMessagingSender: SenderView }>(UPDATE, adminToken, {
        id: own.id,
        input: { displayNumber: '+919800000031', dailyCap: 25 },
      });
      expect(res.errors).toBeUndefined();
      expect(res.data?.adminUpdateMessagingSender).toMatchObject({
        displayNumber: '+919800000031',
        dailyCap: 25,
      });

      const refused = await gql(UPDATE, adminToken, {
        id: own.id,
        input: { instituteDailyCap: 3 },
      });
      expect(code(refused)).toBe('VALIDATION_FAILED');
      const { rows } = await superPool.query<{ institute_daily_cap: number | null }>(
        'SELECT institute_daily_cap FROM messaging_senders WHERE id = $1',
        [own.id],
      );
      expect(rows).toEqual([{ institute_daily_cap: null }]);
    });

    it('should show the default rate and change it within 1 to 1000', async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000035',
        accessToken: newToken(),
        dailyCap: 10,
      });
      expect(own.messagesPerSecond).toBe(10);
      const stored = async () => {
        const { rows } = await superPool.query<{ messages_per_second: number }>(
          'SELECT messages_per_second FROM messaging_senders WHERE id = $1',
          [own.id],
        );
        return rows[0]?.messages_per_second;
      };

      const res = await gql<{ adminUpdateMessagingSender: SenderView }>(UPDATE, adminToken, {
        id: own.id,
        input: { messagesPerSecond: 80 },
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.adminUpdateMessagingSender.messagesPerSecond).toBe(80);
      expect(res.data?.adminUpdateMessagingSender.dailyCap).toBe(10);
      expect(await stored()).toBe(80);
      for (const messagesPerSecond of [0, 1001, -1]) {
        const refused = await gql(UPDATE, adminToken, {
          id: own.id,
          input: { messagesPerSecond },
        });
        expect(code(refused)).toBe('VALIDATION_FAILED');
      }
      expect(await stored()).toBe(80);
      for (const token of [instituteToken, resellerToken, supportToken]) {
        const refused = await gql(UPDATE, token, { id: own.id, input: { messagesPerSecond: 5 } });
        expect(code(refused)).toBe('FORBIDDEN');
      }
      expect(await stored()).toBe(80);
    });

    it('should refuse a rate outside 1 to 1000 in the database, as the admin role', async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000036',
        accessToken: newToken(),
        dailyCap: 10,
      });

      const client = await superPool.connect();
      try {
        for (const rate of [0, 1001]) {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE roviq_admin');
          await expect(
            client.query('UPDATE messaging_senders SET messages_per_second = $1 WHERE id = $2', [
              rate,
              own.id,
            ]),
          ).rejects.toMatchObject({ code: '23514', constraint: 'chk_messaging_senders_rate' });
          await client.query('ROLLBACK');
        }
      } finally {
        client.release();
      }
    });

    it("should clear the sender's breaker and throttle when it is activated", async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000037',
        accessToken: newToken(),
        dailyCap: 10,
      });
      await gql(BLOCK, adminToken, { id: own.id });
      const del = vi.spyOn(result.app.get<Redis>(REDIS_CLIENT), 'del');

      const res = await gql(ACTIVATE, adminToken, { id: own.id });

      expect(res.errors).toBeUndefined();
      expect(del).toHaveBeenCalledWith(
        `notification:breaker:sender:${own.id}`,
        `notification:sender-throttle:${own.id}`,
      );
    });

    it("should set and clear the platform sender's share limit", async () => {
      const platform = await registerOk({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000032',
        accessToken: newToken(),
        dailyCap: 10,
        instituteDailyCap: 4,
      });

      const cleared = await gql<{ adminUpdateMessagingSender: SenderView }>(UPDATE, adminToken, {
        id: platform.id,
        input: { instituteDailyCap: null },
      });

      expect(cleared.errors).toBeUndefined();
      expect(cleared.data?.adminUpdateMessagingSender.instituteDailyCap).toBeNull();
      expect(cleared.data?.adminUpdateMessagingSender.dailyCap).toBe(10);
    });

    it('should answer MESSAGING_SENDER_NOT_FOUND for an unknown id', async () => {
      const unknown = randomUUID();
      for (const [query, vars] of [
        [UPDATE, { id: unknown, input: { dailyCap: 5 } }],
        [ROTATE, { id: unknown, accessToken: newToken() }],
        [PAUSE, { id: unknown }],
        [DELETE, { id: unknown }],
      ] as const) {
        expect(code(await gql(query, adminToken, vars))).toBe('MESSAGING_SENDER_NOT_FOUND');
      }
    });

    it('should replace the ciphertext on rotate', async () => {
      const own = await registerOk({
        tenantId: instB.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000033',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const before = await storedSecret(own.id);
      const replacement = newToken();

      const res = await gql(ROTATE, adminToken, { id: own.id, accessToken: replacement });

      expect(res.errors).toBeUndefined();
      expect(JSON.stringify(res)).not.toContain(replacement);
      const after = await storedSecret(own.id);
      assert(before && after);
      expect(after.equals(before)).toBe(false);
      expect(cipher.decrypt(after)).toBe(replacement);
    });

    it('should allow each named transition and refuse the others', async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000034',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const status = async () => {
        const { rows } = await superPool.query<{ status: string }>(
          'SELECT status FROM messaging_senders WHERE id = $1',
          [own.id],
        );
        return rows[0]?.status;
      };
      const step = async (query: string, expected: string) => {
        const res = await gql<Record<string, { status: string }>>(query, adminToken, {
          id: own.id,
        });
        expect(res.errors).toBeUndefined();
        expect(await status()).toBe(expected);
      };
      const refuse = async (query: string) => {
        const before = await status();
        expect(code(await gql(query, adminToken, { id: own.id }))).toBe('INVALID_STATE_TRANSITION');
        expect(await status()).toBe(before);
      };

      await refuse(ACTIVATE); // ACTIVE → ACTIVE
      await step(PAUSE, 'PAUSED');
      await refuse(PAUSE); // PAUSED → PAUSED
      await step(ACTIVATE, 'ACTIVE');
      await step(BLOCK, 'BLOCKED');
      await refuse(PAUSE); // BLOCKED → PAUSED
      await refuse(BLOCK); // BLOCKED → BLOCKED
      await step(ACTIVATE, 'ACTIVE');
      await step(PAUSE, 'PAUSED');
      await step(BLOCK, 'BLOCKED');
    });

    it('should delete the token with the sender and free the institute for a new one', async () => {
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000035',
        accessToken: newToken(),
        dailyCap: 10,
      });

      const res = await gql<{ adminDeleteMessagingSender: boolean }>(DELETE, adminToken, {
        id: own.id,
      });

      expect(res.data?.adminDeleteMessagingSender).toBe(true);
      expect(await storedSecret(own.id)).toBeNull();
      const { rows } = await superPool.query<{ deleted_by: string | null; live: boolean }>(
        'SELECT deleted_by, deleted_at IS NULL AS live FROM messaging_senders WHERE id = $1',
        [own.id],
      );
      expect(rows).toEqual([{ deleted_by: SEED_IDS.USER_ADMIN, live: false }]);
      const list = await gql<{ adminMessagingSenders: SenderView[] }>(LIST, adminToken);
      expect(list.data?.adminMessagingSenders.map((s) => s.id)).not.toContain(own.id);
      expect(code(await gql(DELETE, adminToken, { id: own.id }))).toBe(
        'MESSAGING_SENDER_NOT_FOUND',
      );

      await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000036',
        accessToken: newToken(),
        dailyCap: 10,
      });
    });
  });

  describe('adminWhatsAppUsage', () => {
    const insertDelivery = async (row: {
      tenantId: string | null;
      recipient: string;
      type?: string;
      channel?: string;
      status?: string;
      category?: string | null;
      at: string;
    }) => {
      const status = row.status ?? 'SENT';
      const { rows } = await superPool.query<{ id: string }>(
        `INSERT INTO notification_deliveries
           (scope, tenant_id, recipient_user_id, type, channel, provider, status,
            skip_reason, error_code, template_category, created_at)
         VALUES ($1, $2, $3, $10, $4, 'whatsapp_cloud', $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          row.tenantId ? 'institute' : 'platform',
          row.tenantId,
          row.recipient,
          row.channel ?? 'WHATSAPP',
          status,
          status === 'SKIPPED' ? 'sender_cap' : null,
          status === 'FAILED' ? 'provider_error' : null,
          row.category === undefined ? 'UTILITY' : row.category,
          row.at,
          row.type ?? 'ATTENDANCE_ABSENT',
        ],
      );
      const [inserted] = rows;
      assert(inserted);
      createdDeliveryIds.push(inserted.id);
    };

    const mine = (rows: UsageRow[]) =>
      rows
        .filter(
          (r) =>
            r.tenantId === null || r.tenantId === instA.tenantId || r.tenantId === instB.tenantId,
        )
        .sort((x, y) =>
          `${x.tenantId}|${x.templateCategory}`.localeCompare(
            `${y.tenantId}|${y.templateCategory}`,
          ),
        );

    beforeAll(async () => {
      const a = instA.tenantId;
      const b = instB.tenantId;
      const ra = instA.userId;
      const rb = instB.userId;
      // October 2031 in India time runs from 2031-09-30T18:30:00Z to 2031-10-31T18:30:00Z.
      await insertDelivery({ tenantId: a, recipient: ra, at: '2031-09-30T18:30:00Z' });
      await insertDelivery({ tenantId: a, recipient: ra, at: '2031-10-31T18:29:59Z' });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        category: 'MARKETING',
        at: '2031-10-15T06:00:00Z',
      });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        category: null,
        at: '2031-10-15T06:00:00Z',
      });
      await insertDelivery({ tenantId: a, recipient: ra, at: '2031-09-30T18:29:59Z' });
      await insertDelivery({ tenantId: a, recipient: ra, at: '2031-10-31T18:30:00Z' });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        status: 'FAILED',
        at: '2031-10-10T06:00:00Z',
      });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        status: 'SKIPPED',
        at: '2031-10-10T06:00:00Z',
      });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        status: 'DELIVERED',
        at: '2031-10-10T06:00:00Z',
      });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        channel: 'EMAIL',
        at: '2031-10-10T06:00:00Z',
      });
      for (let i = 0; i < 3; i += 1) {
        await insertDelivery({
          tenantId: b,
          recipient: rb,
          category: 'AUTHENTICATION',
          at: '2031-10-20T06:00:00Z',
        });
      }
      await insertDelivery({
        tenantId: b,
        recipient: rb,
        status: 'FAILED',
        category: 'AUTHENTICATION',
        at: '2031-10-20T06:00:00Z',
      });
      await insertDelivery({ tenantId: null, recipient: ra, at: '2031-10-05T06:00:00Z' });
      // The platform's delivery canary (ROV-329) is a test message, not usage.
      await insertDelivery({
        tenantId: null,
        recipient: ra,
        type: 'DELIVERY_CANARY',
        at: '2031-10-05T06:15:00Z',
      });
    });

    it('should count SENT WhatsApp messages per institute and category in India time, without the canary', async () => {
      const res = await gql<{ adminWhatsAppUsage: UsageRow[] }>(USAGE, adminToken, {
        month: '2031-10',
      });

      expect(res.errors).toBeUndefined();
      expect(mine(res.data?.adminWhatsAppUsage ?? [])).toEqual(
        mine([
          { tenantId: null, templateCategory: 'UTILITY', sentCount: 1 },
          { tenantId: instA.tenantId, templateCategory: 'UTILITY', sentCount: 2 },
          { tenantId: instA.tenantId, templateCategory: 'MARKETING', sentCount: 1 },
          { tenantId: instA.tenantId, templateCategory: null, sentCount: 1 },
          { tenantId: instB.tenantId, templateCategory: 'AUTHENTICATION', sentCount: 3 },
        ]),
      );
    });

    it('should put the messages just outside October into their own months', async () => {
      const sept = await gql<{ adminWhatsAppUsage: UsageRow[] }>(USAGE, adminToken, {
        month: '2031-09',
      });
      const nov = await gql<{ adminWhatsAppUsage: UsageRow[] }>(USAGE, adminToken, {
        month: '2031-11',
      });

      expect(mine(sept.data?.adminWhatsAppUsage ?? [])).toEqual([
        { tenantId: instA.tenantId, templateCategory: 'UTILITY', sentCount: 1 },
      ]);
      expect(mine(nov.data?.adminWhatsAppUsage ?? [])).toEqual([
        { tenantId: instA.tenantId, templateCategory: 'UTILITY', sentCount: 1 },
      ]);
    });

    it.each(['2031-13', '2031-1', '2031-00', '31-10', '2031-10-01', '', 'October'])(
      'should refuse the month %j',
      async (month) => {
        expect(code(await gql(USAGE, adminToken, { month }))).toBe('VALIDATION_FAILED');
      },
    );
  });

  describe('adminSmsUsage', () => {
    const insertDelivery = async (row: {
      tenantId: string | null;
      recipient: string;
      type: string;
      channel?: string;
      status?: string;
      at: string;
    }) => {
      const status = row.status ?? 'SENT';
      const channel = row.channel ?? 'SMS';
      const { rows } = await superPool.query<{ id: string }>(
        `INSERT INTO notification_deliveries
           (scope, tenant_id, recipient_user_id, type, channel, provider, status,
            skip_reason, error_code, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          row.tenantId ? 'institute' : 'platform',
          row.tenantId,
          row.recipient,
          row.type,
          channel,
          channel === 'SMS' ? 'sms_http' : 'whatsapp_cloud',
          status,
          status === 'SKIPPED' ? 'no_template' : null,
          status === 'FAILED' ? 'SMS_REJECTED' : null,
          row.at,
        ],
      );
      const [inserted] = rows;
      assert(inserted);
      createdDeliveryIds.push(inserted.id);
    };

    const mine = (rows: SmsUsageRow[]) =>
      rows
        .filter(
          (r) =>
            r.tenantId === null || r.tenantId === instA.tenantId || r.tenantId === instB.tenantId,
        )
        .sort((x, y) => `${x.tenantId}|${x.type}`.localeCompare(`${y.tenantId}|${y.type}`));

    const usage = async (month: string) => {
      const res = await gql<{ adminSmsUsage: SmsUsageRow[] }>(SMS_USAGE, adminToken, { month });
      expect(res.errors).toBeUndefined();
      return mine(res.data?.adminSmsUsage ?? []);
    };

    beforeAll(async () => {
      const a = instA.tenantId;
      const b = instB.tenantId;
      const ra = instA.userId;
      const rb = instB.userId;
      // March 2032 in India time runs from 2032-02-29T18:30:00Z to 2032-03-31T18:30:00Z.
      const fee = 'FEE_REMINDER';
      const absent = 'ATTENDANCE_ABSENT';
      await insertDelivery({ tenantId: a, recipient: ra, type: fee, at: '2032-02-29T18:30:00Z' });
      await insertDelivery({ tenantId: a, recipient: ra, type: fee, at: '2032-03-31T18:29:59Z' });
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        type: absent,
        at: '2032-03-15T06:00:00Z',
      });
      await insertDelivery({ tenantId: a, recipient: ra, type: fee, at: '2032-02-29T18:29:59Z' });
      await insertDelivery({ tenantId: a, recipient: ra, type: fee, at: '2032-03-31T18:30:00Z' });
      for (const status of ['FAILED', 'SKIPPED']) {
        await insertDelivery({
          tenantId: a,
          recipient: ra,
          type: fee,
          status,
          at: '2032-03-10T06:00:00Z',
        });
      }
      await insertDelivery({
        tenantId: a,
        recipient: ra,
        type: fee,
        channel: 'WHATSAPP',
        at: '2032-03-10T06:00:00Z',
      });
      for (let i = 0; i < 3; i += 1) {
        await insertDelivery({
          tenantId: b,
          recipient: rb,
          type: absent,
          at: '2032-03-20T06:00:00Z',
        });
      }
      await insertDelivery({
        tenantId: b,
        recipient: rb,
        type: absent,
        status: 'FAILED',
        at: '2032-03-20T06:00:00Z',
      });
      await insertDelivery({
        tenantId: b,
        recipient: rb,
        type: absent,
        channel: 'WHATSAPP',
        at: '2032-03-20T06:00:00Z',
      });
      await insertDelivery({
        tenantId: null,
        recipient: ra,
        type: 'IMPERSONATION_OTP',
        at: '2032-03-05T06:00:00Z',
      });
      await insertDelivery({
        tenantId: null,
        recipient: ra,
        type: 'DELIVERY_CANARY',
        at: '2032-03-05T06:15:00Z',
      });
    });

    it('should count SENT SMS messages per institute and type in India time, without the canary', async () => {
      expect(await usage('2032-03')).toEqual(
        mine([
          { tenantId: null, type: 'IMPERSONATION_OTP', sentCount: 1 },
          { tenantId: instA.tenantId, type: 'FEE_REMINDER', sentCount: 2 },
          { tenantId: instA.tenantId, type: 'ATTENDANCE_ABSENT', sentCount: 1 },
          { tenantId: instB.tenantId, type: 'ATTENDANCE_ABSENT', sentCount: 3 },
        ]),
      );
    });

    it('should put the messages just outside March into their own months', async () => {
      expect(await usage('2032-02')).toEqual([
        { tenantId: instA.tenantId, type: 'FEE_REMINDER', sentCount: 1 },
      ]);
      expect(await usage('2032-04')).toEqual([
        { tenantId: instA.tenantId, type: 'FEE_REMINDER', sentCount: 1 },
      ]);
    });

    it('should not count SMS messages in the WhatsApp usage', async () => {
      const res = await gql<{ adminWhatsAppUsage: UsageRow[] }>(USAGE, adminToken, {
        month: '2032-03',
      });

      expect(res.errors).toBeUndefined();
      const byTenant = (rows: UsageRow[]) =>
        rows
          .filter((r) => r.tenantId === instA.tenantId || r.tenantId === instB.tenantId)
          .sort((x, y) => `${x.tenantId}`.localeCompare(`${y.tenantId}`));
      expect(byTenant(res.data?.adminWhatsAppUsage ?? [])).toEqual(
        byTenant([
          { tenantId: instA.tenantId, templateCategory: null, sentCount: 1 },
          { tenantId: instB.tenantId, templateCategory: null, sentCount: 1 },
        ]),
      );
    });

    it.each(['2032-13', '2032-3', '2032-00', '32-03', '2032-03-01', '', 'March'])(
      'should refuse the month %j',
      async (month) => {
        expect(code(await gql(SMS_USAGE, adminToken, { month }))).toBe('VALIDATION_FAILED');
      },
    );
  });

  describe('sender:apply, the platform sender applied with no admin signed in (#678)', () => {
    let audit: MockInstance<AuditEmitter['emit']>;
    const number = () => providerNumber();
    const apply = (request: {
      providerNumberId: string;
      accessToken: string;
      dailyCap?: number;
      instituteDailyCap?: number | null;
      displayNumber?: string;
    }) => {
      const wanted = {
        providerAccountId: SPEC_ACCOUNT,
        displayNumber: '+919800000678',
        dailyCap: 250,
        instituteDailyCap: 100,
        ...request,
      };
      showAs(wanted.providerNumberId, wanted.displayNumber);
      return runSenderApply(
        {
          service: result.app.get(AdminMessagingService),
          audit: result.app.get(AuditEmitter),
          ctx: mkAdminCtx(SENDER_APPLY_ORIGIN),
        },
        wanted,
      );
    };
    const senderOf = async (providerNumberId: string) => {
      const { rows } = await superPool.query<{
        id: string;
        scope: string;
        tenant_id: string | null;
        daily_cap: number;
        institute_daily_cap: number | null;
        display_number: string;
      }>(
        `SELECT id, scope, tenant_id, daily_cap, institute_daily_cap, display_number
           FROM messaging_senders WHERE provider_number_id = $1 AND deleted_at IS NULL`,
        [providerNumberId],
      );
      return rows;
    };

    beforeEach(() => {
      emit = vi.spyOn(EventBusService.prototype, 'emit');
      audit = vi.spyOn(AuditEmitter.prototype, 'emit').mockResolvedValue(undefined);
    });

    it('should register, then change nothing, then replace the token, then update the caps', async () => {
      const providerNumberId = number();
      const first = newToken();

      expect(await apply({ providerNumberId, accessToken: first })).toEqual({
        line: 'registered',
        ok: true,
      });
      const [row] = await senderOf(providerNumberId);
      assert(row);
      createdSenderIds.add(row.id);
      expect(row).toEqual({
        id: row.id,
        scope: 'platform',
        tenant_id: null,
        daily_cap: 250,
        institute_daily_cap: 100,
        display_number: '+919800000678',
      });
      const stored = await storedSecret(row.id);
      assert(stored);
      expect(cipher.decrypt(stored)).toBe(first);
      expect(stored.includes(Buffer.from(first, 'utf8'))).toBe(false);
      expect(emit).toHaveBeenCalledWith('NOTIFICATION.whatsapp_templates.sync_requested', {
        providerAccountId: SPEC_ACCOUNT,
        tenantId: null,
      });
      expect(audit).toHaveBeenCalledTimes(1);
      expect(audit.mock.calls[0]?.[0]).toMatchObject({
        scope: 'platform',
        action: 'senderApply',
        actionType: 'CREATE',
        entityType: 'MessagingSender',
        entityId: row.id,
        syntheticOrigin: SENDER_APPLY_ORIGIN,
        metadata: {
          changes: ['registered'],
          input: { providerNumberId, accessToken: '[REDACTED]' },
        },
      });

      audit.mockClear();
      emit.mockClear();
      expect(await apply({ providerNumberId, accessToken: first })).toEqual({
        line: 'unchanged',
        ok: true,
      });
      expect(audit).not.toHaveBeenCalled();
      expect(emit).not.toHaveBeenCalled();
      expect(await senderOf(providerNumberId)).toHaveLength(1);

      // The account, the number and the cap not given: each stays as it is stored (#681).
      expect(
        await runSenderApply(
          {
            service: result.app.get(AdminMessagingService),
            audit: result.app.get(AuditEmitter),
            ctx: mkAdminCtx(SENDER_APPLY_ORIGIN),
          },
          {
            providerNumberId,
            providerAccountId: null,
            displayNumber: null,
            dailyCap: null,
            instituteDailyCap: 100,
            accessToken: first,
          },
        ),
      ).toEqual({ line: 'unchanged', ok: true });
      expect(await senderOf(providerNumberId)).toEqual([row]);

      const second = newToken();
      expect(await apply({ providerNumberId, accessToken: second })).toEqual({
        line: 'token replaced',
        ok: true,
      });
      const replaced = await storedSecret(row.id);
      assert(replaced);
      expect(cipher.decrypt(replaced)).toBe(second);
      expect(audit.mock.calls[0]?.[0]).toMatchObject({ actionType: 'UPDATE', entityId: row.id });

      expect(
        await apply({
          providerNumberId,
          accessToken: second,
          dailyCap: 400,
          instituteDailyCap: 50,
        }),
      ).toEqual({ line: 'caps updated', ok: true });
      expect((await senderOf(providerNumberId))[0]).toMatchObject({
        id: row.id,
        daily_cap: 400,
        institute_daily_cap: 50,
      });

      // Nothing the command reports or records holds a token.
      const recorded = JSON.stringify(audit.mock.calls);
      expect(recorded).not.toContain(first);
      expect(recorded).not.toContain(second);
    });

    it('should write nothing and answer the code when the provider refuses the token', async () => {
      const providerNumberId = number();
      const before = await counts();

      expect(await apply({ providerNumberId, accessToken: `refused-${randomUUID()}` })).toEqual({
        line: 'MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES',
        ok: false,
      });

      expect(await counts()).toEqual(before);
      expect(audit).not.toHaveBeenCalled();
    });

    it('should refuse a second platform sender on another number', async () => {
      const first = number();
      expect(await apply({ providerNumberId: first, accessToken: newToken() })).toEqual({
        line: 'registered',
        ok: true,
      });
      const [row] = await senderOf(first);
      assert(row);
      createdSenderIds.add(row.id);

      const other = number();
      expect(await apply({ providerNumberId: other, accessToken: newToken() })).toEqual({
        line: 'MESSAGING_SENDER_EXISTS',
        ok: false,
      });
      expect(await senderOf(other)).toEqual([]);
    });

    it("should leave an institute's own sender alone", async () => {
      const providerNumberId = number();
      const own = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId,
        displayNumber: '+919800000679',
        accessToken: newToken(),
        dailyCap: 20,
      });

      expect(await apply({ providerNumberId, accessToken: newToken() })).toEqual({
        line: 'MESSAGING_SENDER_EXISTS',
        ok: false,
      });
      expect((await senderOf(providerNumberId))[0]).toMatchObject({
        id: own.id,
        scope: 'institute',
        daily_cap: 20,
      });
    });
  });

  describe('WhatsApp templates (ROV-333)', () => {
    const TEMPLATES = `query ($senderId: ID!) {
      adminMessagingTemplates(senderId: $senderId) {
        name language status declaredCategory approvedCategory rejectedReason outOfStep sendable
      }
    }`;
    const SYNC = 'mutation ($senderId: ID!) { adminSyncWhatsAppTemplates(senderId: $senderId) }';

    // Mocks are restored after every test; on the prototype, every instance of the bus is seen.
    beforeEach(() => {
      emit = vi.spyOn(EventBusService.prototype, 'emit');
    });

    it('should refuse a token the provider will not let manage templates, and store nothing', async () => {
      const before = await counts();

      const res = await register({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000041',
        accessToken: `refused-${randomUUID()}`,
        dailyCap: 10,
      });

      expect(code(res)).toBe('MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES');
      expect(await counts()).toEqual(before);
    });

    it('should refuse to register when the provider cannot be reached to check the token', async () => {
      const before = await counts();

      const res = await register({
        providerNumberId: providerNumber(),
        displayNumber: '+919800000042',
        accessToken: `down-${randomUUID()}`,
        dailyCap: 10,
      });

      expect(code(res)).toBe('MESSAGING_PROVIDER_UNREACHABLE');
      expect(await counts()).toEqual(before);
    });

    it('should store the account and ask for a sync once the sender is registered', async () => {
      emit.mockClear();
      const sender = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000043',
        accessToken: newToken(),
        dailyCap: 10,
      });

      const { rows } = await superPool.query<{ provider_account_id: string }>(
        'SELECT provider_account_id FROM messaging_senders WHERE id = $1',
        [sender.id],
      );
      expect(rows).toEqual([{ provider_account_id: SPEC_ACCOUNT }]);
      expect(emit).toHaveBeenCalledWith('NOTIFICATION.whatsapp_templates.sync_requested', {
        providerAccountId: SPEC_ACCOUNT,
        tenantId: null,
      });
      await removeSenders([sender.id]);
    });

    it('should list the account templates, sendable only when approved as declared, without retired names', async () => {
      const sender = await registerOk({
        tenantId: instB.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000044',
        accessToken: newToken(),
        dailyCap: 10,
      });
      const names = ['a', 'b', 'c'].map((k) => `spec_${k}_${randomUUID().slice(0, 6)}`);
      await superPool.query(
        `INSERT INTO messaging_templates
           (provider_account_id, name, language, declared_category, approved_category,
            content_hash, status, retired, created_by, updated_by)
         VALUES ($1, $2, 'en', 'UTILITY', 'UTILITY', 'h', 'APPROVED', false, $5, $5),
                ($1, $3, 'en', 'UTILITY', 'MARKETING', 'h', 'APPROVED', false, $5, $5),
                ($1, $4, 'en', 'UTILITY', NULL, 'h', 'REJECTED', true, $5, $5)`,
        [SPEC_ACCOUNT, names[0], names[1], names[2], SEED_IDS.USER_ADMIN],
      );
      try {
        const res = await gql<{
          adminMessagingTemplates: Array<{ name: string; sendable: boolean }>;
        }>(TEMPLATES, adminToken, { senderId: sender.id });

        expect(res.errors).toBeUndefined();
        const mine = (res.data?.adminMessagingTemplates ?? []).filter((t) =>
          names.includes(t.name),
        );
        expect(mine.map((t) => [t.name, t.sendable])).toEqual([
          [names[0], true],
          [names[1], false],
        ]);
      } finally {
        await superPool.query('DELETE FROM messaging_templates WHERE name = ANY($1)', [names]);
        await removeSenders([sender.id]);
      }
    });

    it("should show what the provider reports about the sender, with its account's newest event", async () => {
      const account = `9${Date.now()}`;
      specAccounts.push(account);
      const sender = await registerOk({
        tenantId: instB.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000045',
        accessToken: newToken(),
        dailyCap: 1000,
        providerAccountId: account,
      });
      const REPORTS = `query { adminMessagingSenders { id qualityRating providerDailyLimit
        latestAccountEvent { field kind alert receivedAt } } }`;
      const read = async (token: string) => {
        const res = await gql<{ adminMessagingSenders: Array<{ id: string }> }>(REPORTS, token);
        return {
          row: res.data?.adminMessagingSenders.find(({ id }) => id === sender.id),
          code: res.errors?.[0]?.extensions?.code,
        };
      };
      expect((await read(adminToken)).row).toEqual({
        id: sender.id,
        qualityRating: null,
        providerDailyLimit: null,
        latestAccountEvent: null,
      });
      await superPool.query(
        `UPDATE messaging_senders SET quality_rating = 'RED', provider_daily_limit = 250 WHERE id = $1`,
        [sender.id],
      );
      await superPool.query(
        `INSERT INTO messaging_account_events
           (provider_account_id, field, kind, event_key, alert, received_at)
         VALUES ($1, 'account_update', 'ACCOUNT_VIOLATION', 'k1', 'WARNING', now() - interval '1 hour'),
                ($1, 'security', 'PIN_CHANGED', 'k2', 'SECURITY', now())`,
        [account],
      );
      try {
        expect((await read(adminToken)).row).toEqual({
          id: sender.id,
          qualityRating: 'RED',
          providerDailyLimit: 250,
          latestAccountEvent: {
            field: 'security',
            kind: 'PIN_CHANGED',
            alert: 'SECURITY',
            receivedAt: expect.any(String),
          },
        });
        for (const token of [instituteToken, resellerToken]) {
          expect(await read(token)).toEqual({ row: undefined, code: 'FORBIDDEN' });
        }
      } finally {
        await superPool.query(
          'DELETE FROM messaging_account_events WHERE provider_account_id = $1',
          [account],
        );
      }
    });

    it('should leave out an event about another number of the account, and prefer one that alerts', async () => {
      const account = `8${Date.now()}`;
      specAccounts.push(account);
      const add = (tenantId: string, displayNumber: string) =>
        registerOk({
          tenantId,
          providerNumberId: providerNumber(),
          displayNumber,
          accessToken: newToken(),
          dailyCap: 1000,
          providerAccountId: account,
        });
      const first = await add(instA.tenantId, '+919800000046');
      const second = await add(instB.tenantId, '+919800000047');
      const addEvent = (kind: string, alert: string | null, minutesAgo: number, about?: string) =>
        superPool.query(
          `INSERT INTO messaging_account_events
             (provider_account_id, field, kind, event_key, alert, about_number, sender_id, received_at)
           VALUES ($1, 'account_update', $2, $2, $3, $4, $5, now() - make_interval(mins => $6))`,
          [account, kind, alert, about !== undefined, about ?? null, minutesAgo],
        );
      const shown = async () => {
        const res = await gql<{
          adminMessagingSenders: Array<{ id: string; latestAccountEvent: { kind: string } | null }>;
        }>('query { adminMessagingSenders { id latestAccountEvent { kind } } }', adminToken);
        const rows = res.data?.adminMessagingSenders ?? [];
        return [first, second].map(
          ({ id }) => rows.find((row) => row.id === id)?.latestAccountEvent?.kind,
        );
      };
      try {
        await addEvent('HISTORY_OLD', null, 60);
        expect(await shown()).toEqual(['HISTORY_OLD', 'HISTORY_OLD']);
        await addEvent('RESTRICTED_ACCOUNT', 'RESTRICTED', 30);
        await addEvent('HISTORY_NEW', null, 10);
        expect(await shown()).toEqual(['RESTRICTED_ACCOUNT', 'RESTRICTED_ACCOUNT']);
        await addEvent('FLAGGED_FIRST', 'FLAGGED', 5, first.id);
        expect(await shown()).toEqual(['FLAGGED_FIRST', 'RESTRICTED_ACCOUNT']);
      } finally {
        await superPool.query(
          'DELETE FROM messaging_account_events WHERE provider_account_id = $1',
          [account],
        );
      }
    });

    it('should ask for a sync on request, and refuse a role that may only read senders', async () => {
      const sender = await registerOk({
        tenantId: instA.tenantId,
        providerNumberId: providerNumber(),
        displayNumber: '+919800000045',
        accessToken: newToken(),
        dailyCap: 10,
      });
      emit.mockClear();

      const ok = await gql<{ adminSyncWhatsAppTemplates: boolean }>(SYNC, adminToken, {
        senderId: sender.id,
      });
      const refused = await gql(SYNC, supportToken, { senderId: sender.id });

      expect(ok.data?.adminSyncWhatsAppTemplates).toBe(true);
      expect(emit).toHaveBeenCalledTimes(1);
      expect(code(refused)).toBe('FORBIDDEN');
      expect(code(await gql(SYNC, adminToken, { senderId: randomUUID() }))).toBe(
        'MESSAGING_SENDER_NOT_FOUND',
      );
      await removeSenders([sender.id]);
    });
  });
});
