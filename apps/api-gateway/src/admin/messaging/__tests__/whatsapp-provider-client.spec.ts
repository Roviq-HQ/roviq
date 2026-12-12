import type { ConfigService } from '@nestjs/config';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  limitOfTier,
  MAX_ACCOUNTS,
  toE164,
  UNLIMITED_TIER_LIMIT,
  WhatsAppProviderClient,
} from '../whatsapp-provider-client.ts';
import {
  emptyProviderState,
  FAKE_PROVIDER_BASE,
  type FakeProviderState,
  fakeWhatsAppProvider,
  MANAGEMENT,
  MESSAGING,
} from './fake-whatsapp-provider.ts';

const TOKEN = 'unit-spec-provider-token';
const ACCOUNT = '900000000000501';
const BUSINESS = '900000000000502';
const APP_TOKEN = '123456|unit-spec-app-secret';

function client(state: FakeProviderState, config: Record<string, string> = {}) {
  const values: Record<string, string> = { WHATSAPP_API_BASE_URL: FAKE_PROVIDER_BASE, ...config };
  const provider = fakeWhatsAppProvider(state);
  const configService = createMock<ConfigService>({ get: vi.fn((key: string) => values[key]) });
  return {
    client: new WhatsAppProviderClient(configService, provider.request),
    seen: provider.seen,
  };
}

function stateWithToken(overrides: Partial<FakeProviderState> = {}): FakeProviderState {
  const state = { ...emptyProviderState(), ...overrides };
  state.tokens.set(TOKEN, {
    permissions: [MANAGEMENT, MESSAGING],
    inspect: [ACCOUNT],
    accounts: {
      [ACCOUNT]: {
        name: 'Campus alerts',
        templates: 'ok',
        numbers: [
          { id: '700000000000001', display: '+91 98765-43210', verifiedName: 'Campus' },
          { id: '700000000000002', display: '15550001111' },
        ],
      },
    },
  });
  return state;
}

describe('WhatsAppProviderClient', () => {
  it('should send the token only in the Authorization header to the configured base URL', async () => {
    const { client: c, seen } = client(stateWithToken());

    await c.permissions(TOKEN);
    await c.accountNumbers(ACCOUNT, TOKEN);

    expect(seen.length).toBe(4);
    for (const request of seen) {
      expect(request.url.startsWith(`${FAKE_PROVIDER_BASE}/`)).toBe(true);
      expect(request.url.includes(TOKEN)).toBe(false);
      expect(request.authorization).toBe(`Bearer ${TOKEN}`);
    }
  });

  it('should list granted permissions', async () => {
    const { client: c } = client(stateWithToken());
    const answer = await c.permissions(TOKEN);
    expect(answer).toEqual({ kind: 'ok', granted: new Set([MANAGEMENT, MESSAGING]) });
  });

  it('should answer invalid_token for a token the provider does not accept', async () => {
    const { client: c } = client(stateWithToken());
    expect(await c.permissions('not-a-token')).toEqual({ kind: 'invalid_token' });
    expect(await c.templateAccess(ACCOUNT, 'not-a-token')).toBe('invalid_token');
  });

  it('should answer unreachable on a network failure and when no base URL is set', async () => {
    const { client: c } = client(stateWithToken());
    expect(await c.templateAccess(ACCOUNT, 'down-token')).toBe('unreachable');

    const unset = new WhatsAppProviderClient(
      createMock<ConfigService>({ get: vi.fn(() => undefined) }),
      vi.fn<typeof fetch>(),
    );
    expect(await unset.permissions(TOKEN)).toEqual({ kind: 'unreachable' });
  });

  it('should answer not_found for a business id and for an account the token cannot see', async () => {
    const { client: c } = client(stateWithToken({ businessIds: new Set([BUSINESS]) }));
    expect(await c.templateAccess(BUSINESS, TOKEN)).toBe('not_found');
    expect(await c.templateAccess('900000000000999', TOKEN)).toBe('not_found');
  });

  it('should answer denied when the token sees the account but not its templates', async () => {
    const state = stateWithToken();
    const token = state.tokens.get(TOKEN);
    const account = token?.accounts[ACCOUNT];
    if (!account) throw new Error('fixture');
    account.templates = 'denied';
    const { client: c } = client(state);
    expect(await c.templateAccess(ACCOUNT, TOKEN)).toBe('denied');
  });

  it('should refuse an id that is not digits before any request', async () => {
    const { client: c, seen } = client(stateWithToken());
    expect(await c.templateAccess('../me', TOKEN)).toBe('not_found');
    expect(seen).toEqual([]);
  });

  it('should treat a provider rate limit as unreachable', async () => {
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: { code: 80008, message: 'rate' } }), { status: 400 }),
    );
    const c = new WhatsAppProviderClient(
      createMock<ConfigService>({ get: vi.fn(() => FAKE_PROVIDER_BASE) }),
      request,
    );
    expect(await c.templateAccess(ACCOUNT, TOKEN)).toBe('unreachable');
  });

  it("should return the account's name and numbers in E.164", async () => {
    const { client: c } = client(stateWithToken());
    expect(await c.accountNumbers(ACCOUNT, TOKEN)).toEqual({
      kind: 'ok',
      accountName: 'Campus alerts',
      numbers: [
        {
          providerNumberId: '700000000000001',
          displayNumber: '+919876543210',
          verifiedName: 'Campus',
        },
        { providerNumberId: '700000000000002', displayNumber: '+15550001111', verifiedName: null },
      ],
    });
  });

  it("should follow at most two pages by cursor, never the provider's next link", async () => {
    const state = stateWithToken();
    const account = state.tokens.get(TOKEN)?.accounts[ACCOUNT];
    if (!account) throw new Error('fixture');
    account.numbers = Array.from({ length: 120 }, (_, i) => ({
      id: String(710000000000000 + i),
      display: `+9198${String(i).padStart(8, '0')}`,
    }));
    const { client: c, seen } = client(state);

    const answer = await c.accountNumbers(ACCOUNT, TOKEN);

    expect(answer.kind === 'ok' && answer.numbers.length).toBe(100);
    const pages = seen.filter((r) => r.url.includes('/phone_numbers'));
    expect(pages.length).toBe(2);
    for (const page of pages) expect(page.url.includes('access_token')).toBe(false);
  });

  it('should inspect the token with itself when no app token is configured', async () => {
    const { client: c, seen } = client(stateWithToken());
    expect(await c.grantedAccounts(TOKEN)).toEqual({ kind: 'ok', accountIds: [ACCOUNT] });
    expect(seen[0]?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('should inspect the token with the app token when both app settings are set', async () => {
    const state = stateWithToken({ appToken: APP_TOKEN });
    const token = state.tokens.get(TOKEN);
    if (!token) throw new Error('fixture');
    token.inspect = 'refused';
    const { client: c, seen } = client(state, {
      WHATSAPP_APP_ID: '123456',
      WHATSAPP_APP_SECRET: 'unit-spec-app-secret',
    });

    expect(await c.grantedAccounts(TOKEN)).toEqual({ kind: 'ok', accountIds: [ACCOUNT] });
    expect(seen[0]?.authorization).toBe(`Bearer ${APP_TOKEN}`);
    expect(seen[0]?.url.includes('unit-spec-app-secret')).toBe(false);
  });

  it('should answer unknown when self-inspection is refused or lists no account', async () => {
    const state = stateWithToken();
    const token = state.tokens.get(TOKEN);
    if (!token) throw new Error('fixture');
    token.inspect = 'refused';
    expect(await client(state).client.grantedAccounts(TOKEN)).toEqual({ kind: 'unknown' });
    token.inspect = [];
    expect(await client(state).client.grantedAccounts(TOKEN)).toEqual({ kind: 'unknown' });
  });

  it(`should follow at most ${MAX_ACCOUNTS} accounts`, async () => {
    const state = stateWithToken();
    const token = state.tokens.get(TOKEN);
    if (!token) throw new Error('fixture');
    token.inspect = Array.from({ length: 8 }, (_, i) => String(900000000000600 + i));
    const answer = await client(state).client.grantedAccounts(TOKEN);
    expect(answer.kind === 'ok' && answer.accountIds.length).toBe(MAX_ACCOUNTS);
  });
});

describe('WhatsAppProviderClient.accountOfNumber', () => {
  const NUMBER = '700000000000001';

  it("should return the account entity's id from the number's health answer", async () => {
    const { client: c, seen } = client(stateWithToken());

    expect(await c.accountOfNumber(NUMBER, TOKEN)).toEqual({
      kind: 'ok',
      providerAccountId: ACCOUNT,
    });
    expect(seen).toEqual([
      {
        url: `${FAKE_PROVIDER_BASE}/${NUMBER}?fields=health_status`,
        authorization: `Bearer ${TOKEN}`,
      },
    ]);
  });

  it('should answer no_account when the health answer lists no account entity', async () => {
    const state = stateWithToken();
    const number = state.tokens.get(TOKEN)?.accounts[ACCOUNT]?.numbers[0];
    if (!number) throw new Error('fixture');
    number.healthWithoutAccount = true;
    const { client: c } = client(state);
    expect(await c.accountOfNumber(NUMBER, TOKEN)).toEqual({ kind: 'no_account' });
  });

  it('should answer no_account when the account entity carries no usable id', async () => {
    const request = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            health_status: { entities: [{ entity_type: 'WABA', id: 'not-digits' }, 'noise'] },
          }),
          { status: 200 },
        ),
    );
    const configService = createMock<ConfigService>({ get: vi.fn(() => FAKE_PROVIDER_BASE) });
    const c = new WhatsAppProviderClient(configService, request);
    expect(await c.accountOfNumber(NUMBER, TOKEN)).toEqual({ kind: 'no_account' });
  });

  it('should answer not_found for an id that is an account, a business or unknown to the token', async () => {
    const { client: c } = client(stateWithToken({ businessIds: new Set([BUSINESS]) }));
    expect(await c.accountOfNumber(ACCOUNT, TOKEN)).toEqual({ kind: 'not_found' });
    expect(await c.accountOfNumber(BUSINESS, TOKEN)).toEqual({ kind: 'not_found' });
    expect(await c.accountOfNumber('700000000000999', TOKEN)).toEqual({ kind: 'not_found' });
  });

  it('should answer invalid_token for a token the provider does not accept', async () => {
    const { client: c } = client(stateWithToken());
    expect(await c.accountOfNumber(NUMBER, 'another-token')).toEqual({ kind: 'invalid_token' });
  });

  it('should answer unreachable when the request fails or times out', async () => {
    const { client: c } = client(stateWithToken());
    expect(await c.accountOfNumber(NUMBER, 'down-token')).toEqual({ kind: 'unreachable' });

    const timedOut = vi.fn<typeof fetch>(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    const configService = createMock<ConfigService>({ get: vi.fn(() => FAKE_PROVIDER_BASE) });
    const slow = new WhatsAppProviderClient(configService, timedOut);
    expect(await slow.accountOfNumber(NUMBER, TOKEN)).toEqual({ kind: 'unreachable' });
  });

  it('should refuse a number id that is not digits before any request', async () => {
    const { client: c, seen } = client(stateWithToken());
    expect(await c.accountOfNumber('+919876543210', TOKEN)).toEqual({ kind: 'not_found' });
    expect(await c.accountOfNumber('../me', TOKEN)).toEqual({ kind: 'not_found' });
    expect(seen).toEqual([]);
  });
});

describe('WhatsAppProviderClient.messagingLimit', () => {
  const NUMBER = '700000000000001';

  it("should return the provider's limit for the number", async () => {
    const state = stateWithToken();
    const number = state.tokens.get(TOKEN)?.accounts[ACCOUNT]?.numbers[0];
    if (!number) throw new Error('fixture');
    number.limitTier = 'TIER_1K';
    const { client: c, seen } = client(state);

    expect(await c.messagingLimit(NUMBER, TOKEN)).toBe(1000);
    expect(seen).toEqual([
      {
        url: `${FAKE_PROVIDER_BASE}/${NUMBER}?fields=whatsapp_business_manager_messaging_limit`,
        authorization: `Bearer ${TOKEN}`,
      },
    ]);
  });

  it('should answer null when the provider refuses the field, fails or is not asked', async () => {
    const { client: c, seen } = client(stateWithToken());
    expect(await c.messagingLimit(NUMBER, TOKEN)).toBeNull();
    expect(await c.messagingLimit(NUMBER, 'down-token')).toBeNull();
    const before = seen.length;
    expect(await c.messagingLimit('not-digits', TOKEN)).toBeNull();
    expect(seen.length).toBe(before);
  });
});

describe('limitOfTier', () => {
  it.each([
    ['TIER_50', 50],
    ['TIER_250', 250],
    ['TIER_1K', 1000],
    ['TIER_2K', 2000],
    ['TIER_10K', 10_000],
    ['TIER_100K', 100_000],
    ['TIER_UNLIMITED', UNLIMITED_TIER_LIMIT],
  ])('should read %s as %d', (tier, limit) => {
    expect(limitOfTier(tier)).toBe(limit);
  });

  it.each([['TIER_'], ['TIER_0'], ['tier_250'], ['250'], [250], [null], [undefined]])(
    'should not guess a limit from %s',
    (tier) => {
      expect(limitOfTier(tier)).toBeNull();
    },
  );
});

describe('toE164', () => {
  it('should strip spaces and dashes and refuse a short number', () => {
    expect(toE164('+1 631-555-1111')).toBe('+16315551111');
    expect(toE164('12')).toBeNull();
  });
});
