import { ConfigService } from '@nestjs/config';

const REQUEST_TIMEOUT_MS = 10_000;
/** Accounts followed from one token's self-inspection; a sender's token is meant for one. */
export const MAX_ACCOUNTS = 5;
const NUMBERS_PAGE_SIZE = 50;
const MAX_NUMBER_PAGES = 2;
/** The provider's ids are digits. */
const PROVIDER_ID = /^\d{1,32}$/;
/** An opaque page cursor, sent back as it came. */
const PAGE_CURSOR = /^[A-Za-z0-9_\-=]{1,512}$/;
const E164 = /^\+[1-9]\d{6,14}$/;

export const MANAGEMENT_PERMISSION = 'whatsapp_business_management';
export const MESSAGING_PERMISSION = 'whatsapp_business_messaging';

/** What one provider answer means; nothing of its body or address is kept. */
export type ProviderFailure = 'invalid_token' | 'not_found' | 'denied' | 'unreachable';
type Answer = { kind: 'ok'; body: Record<string, unknown> } | { kind: ProviderFailure };

export type TokenPermissions =
  | { kind: 'ok'; granted: ReadonlySet<string> }
  /** The provider would not list them for this token: the later calls decide instead. */
  | { kind: 'unknown' }
  | { kind: 'invalid_token' | 'unreachable' };

export type GrantedAccounts =
  | { kind: 'ok'; accountIds: string[] }
  /** Self-inspection refused, or it names no account: the account id must be given. */
  | { kind: 'unknown' }
  | { kind: 'invalid_token' | 'unreachable' };

export type AccountAccess = 'ok' | ProviderFailure;

export interface ProviderNumber {
  providerNumberId: string;
  displayNumber: string;
  verifiedName: string | null;
}

export type AccountNumbers =
  | { kind: 'ok'; accountName: string | null; numbers: ProviderNumber[] }
  | { kind: ProviderFailure };

export type NumberAccount =
  | { kind: 'ok'; providerAccountId: string }
  /** The provider answered for the number and named no account for it. */
  | { kind: 'no_account' }
  | { kind: ProviderFailure };

/** `TIER_250`, `TIER_1K`, `TIER_100K`: conversations the provider allows in 24 hours. */
const LIMIT_TIER = /^TIER_([1-9]\d{0,5})(K?)$/;
/** What `TIER_UNLIMITED` is taken as: the highest tier that has a number. */
export const UNLIMITED_TIER_LIMIT = 100_000;

/** The provider's limit as a number, or null for a value this code does not know. */
export function limitOfTier(tier: unknown): number | null {
  if (tier === 'TIER_UNLIMITED') return UNLIMITED_TIER_LIMIT;
  if (typeof tier !== 'string') return null;
  const match = LIMIT_TIER.exec(tier);
  if (!match) return null;
  return Number(match[1]) * (match[2] === 'K' ? 1000 : 1);
}

/** The entity of a number's health answer that is its WhatsApp account. */
const ACCOUNT_ENTITY = 'WABA';

/** Rate limits of the provider: try later, not a refusal of the token. */
const THROTTLE_CODES: ReadonlySet<number> = new Set([1, 2, 4, 17, 32, 341, 613]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** A provider id from a JSON answer: a digit string, or a number that survived parsing exactly. */
function providerId(value: unknown): string | null {
  if (typeof value === 'string') return PROVIDER_ID.test(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return null;
}

/** `+1 631-555-1111` → `+16315551111`; null when it is not a full international number. */
export function toE164(display: string): string | null {
  const candidate = `+${display.replace(/\D/g, '')}`;
  return E164.test(candidate) ? candidate : null;
}

function classify(status: number, body: unknown): ProviderFailure {
  if (status >= 500 || status === 429) return 'unreachable';
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  if (error === null) return 'unreachable';
  const code = typeof error.code === 'number' ? error.code : null;
  if (code !== null && (THROTTLE_CODES.has(code) || (code >= 80_000 && code < 81_000))) {
    return 'unreachable';
  }
  if (status === 401 || code === 190 || code === 102) return 'invalid_token';
  // (#100) "nonexisting field" for a business id, "does not exist … missing permissions" for an
  // object the token cannot see: either way not an account of this token.
  if (code === 100 || code === 803) return 'not_found';
  return 'denied';
}

/** The next page's cursor, only when the provider says there is a next page. */
function nextCursor(body: Record<string, unknown>): string | null {
  const paging = isRecord(body.paging) ? body.paging : null;
  if (paging === null || typeof paging.next !== 'string') return null;
  const cursors = isRecord(paging.cursors) ? paging.cursors : null;
  const after = cursors?.after;
  return typeof after === 'string' && PAGE_CURSOR.test(after) ? after : null;
}

/**
 * The gateway's calls to the WhatsApp provider (ROV-333, #677), with the token just given and
 * before it is stored: what the token may do, which accounts and numbers it reaches. Templates
 * themselves are the notification service's. Only `WHATSAPP_API_BASE_URL` is called; the token
 * goes in the Authorization header, except as the `input_token` the self-inspection requires.
 * Logs nothing and keeps no URL or body: both may hold the token.
 */
export class WhatsAppProviderClient {
  private readonly baseUrl: string | null;
  /** `<app id>|<app secret>`, the provider's app token, when both are configured. */
  private readonly appToken: string | null;

  constructor(
    config: ConfigService,
    private readonly request: typeof fetch = fetch,
  ) {
    this.baseUrl = config.get<string>('WHATSAPP_API_BASE_URL')?.replace(/\/+$/, '') ?? null;
    const appId = config.get<string>('WHATSAPP_APP_ID');
    const appSecret = config.get<string>('WHATSAPP_APP_SECRET');
    this.appToken = appId && appSecret ? `${appId}|${appSecret}` : null;
  }

  /** The permissions granted to the token. */
  async permissions(accessToken: string): Promise<TokenPermissions> {
    const answer = await this.get(['me', 'permissions'], {}, accessToken);
    if (answer.kind === 'invalid_token' || answer.kind === 'unreachable') {
      return { kind: answer.kind };
    }
    if (answer.kind !== 'ok' || !Array.isArray(answer.body.data)) return { kind: 'unknown' };
    const granted = new Set<string>();
    for (const row of answer.body.data) {
      if (isRecord(row) && row.status === 'granted' && typeof row.permission === 'string') {
        granted.add(row.permission);
      }
    }
    return { kind: 'ok', granted };
  }

  /**
   * The accounts the token was granted template management on, newest first, at most
   * `MAX_ACCOUNTS`: the token inspecting itself, authorised by the app token when it is
   * configured, else by the token itself. A token granted on every asset lists none.
   */
  async grantedAccounts(accessToken: string): Promise<GrantedAccounts> {
    const answer = await this.get(
      ['debug_token'],
      { input_token: accessToken },
      this.appToken ?? accessToken,
    );
    if (answer.kind === 'unreachable') return { kind: 'unreachable' };
    if (answer.kind !== 'ok') return { kind: 'unknown' };
    const data = isRecord(answer.body.data) ? answer.body.data : null;
    if (data === null) return { kind: 'unknown' };
    if (data.is_valid === false) return { kind: 'invalid_token' };
    const scopes = Array.isArray(data.granular_scopes) ? data.granular_scopes : [];
    const ids: string[] = [];
    for (const scope of scopes) {
      if (!isRecord(scope) || scope.scope !== MANAGEMENT_PERMISSION) continue;
      const targets = Array.isArray(scope.target_ids) ? scope.target_ids : [];
      for (const target of targets) {
        const id = providerId(target);
        if (id !== null && !ids.includes(id)) ids.push(id);
      }
    }
    if (ids.length === 0) return { kind: 'unknown' };
    return { kind: 'ok', accountIds: ids.slice(0, MAX_ACCOUNTS) };
  }

  /** Whether the token may list the account's message templates. */
  async templateAccess(providerAccountId: string, accessToken: string): Promise<AccountAccess> {
    if (!PROVIDER_ID.test(providerAccountId)) return 'not_found';
    const answer = await this.get(
      [providerAccountId, 'message_templates'],
      { fields: 'id', limit: '1' },
      accessToken,
    );
    return answer.kind;
  }

  /** The account's name and numbers, when the token may manage its templates. */
  async accountNumbers(providerAccountId: string, accessToken: string): Promise<AccountNumbers> {
    const access = await this.templateAccess(providerAccountId, accessToken);
    if (access !== 'ok') return { kind: access };
    const numbers = await this.numbers(providerAccountId, accessToken);
    if (numbers.kind !== 'ok') return numbers;
    const account = await this.get([providerAccountId], { fields: 'name' }, accessToken);
    const accountName = account.kind === 'ok' ? stringOrNull(account.body.name) : null;
    return { kind: 'ok', accountName, numbers: numbers.numbers };
  }

  /**
   * The account a number belongs to (#681): the number's health answer lists the nodes a message
   * from it passes through, the account among them. Needs no more than the token's two
   * WhatsApp permissions.
   */
  async accountOfNumber(providerNumberId: string, accessToken: string): Promise<NumberAccount> {
    if (!PROVIDER_ID.test(providerNumberId)) return { kind: 'not_found' };
    const answer = await this.get([providerNumberId], { fields: 'health_status' }, accessToken);
    if (answer.kind !== 'ok') return answer;
    const health = isRecord(answer.body.health_status) ? answer.body.health_status : null;
    const entities = health !== null && Array.isArray(health.entities) ? health.entities : [];
    for (const entity of entities) {
      if (!isRecord(entity) || entity.entity_type !== ACCOUNT_ENTITY) continue;
      const id = providerId(entity.id);
      if (id !== null) return { kind: 'ok', providerAccountId: id };
    }
    return { kind: 'no_account' };
  }

  /**
   * The provider's messaging limit that applies to the number, in 24 hours, or null when the
   * provider does not say (the field is refused, absent or of an unknown value): the caller
   * then uses its own default. Never a reason to refuse a sender.
   */
  async messagingLimit(providerNumberId: string, accessToken: string): Promise<number | null> {
    if (!PROVIDER_ID.test(providerNumberId)) return null;
    const answer = await this.get(
      [providerNumberId],
      { fields: 'whatsapp_business_manager_messaging_limit' },
      accessToken,
    );
    if (answer.kind !== 'ok') return null;
    return limitOfTier(answer.body.whatsapp_business_manager_messaging_limit);
  }

  private async numbers(
    providerAccountId: string,
    accessToken: string,
  ): Promise<{ kind: 'ok'; numbers: ProviderNumber[] } | { kind: ProviderFailure }> {
    const numbers: ProviderNumber[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_NUMBER_PAGES; page += 1) {
      const answer = await this.get(
        [providerAccountId, 'phone_numbers'],
        {
          fields: 'id,display_phone_number,verified_name',
          limit: String(NUMBERS_PAGE_SIZE),
          ...(after !== null && { after }),
        },
        accessToken,
      );
      if (answer.kind !== 'ok') return answer;
      const rows = Array.isArray(answer.body.data) ? answer.body.data : [];
      for (const row of rows) {
        if (!isRecord(row)) continue;
        const id = providerId(row.id);
        const display =
          typeof row.display_phone_number === 'string' ? toE164(row.display_phone_number) : null;
        if (id === null || display === null) continue;
        numbers.push({
          providerNumberId: id,
          displayNumber: display,
          verifiedName: stringOrNull(row.verified_name),
        });
      }
      after = nextCursor(answer.body);
      if (after === null) break;
    }
    return { kind: 'ok', numbers };
  }

  /** One GET to the configured base URL; path segments and values are encoded here. */
  private async get(
    path: string[],
    params: Record<string, string>,
    bearer: string,
  ): Promise<Answer> {
    if (this.baseUrl === null) return { kind: 'unreachable' };
    const query = new URLSearchParams(params).toString();
    const url = `${this.baseUrl}/${path.map(encodeURIComponent).join('/')}${query ? `?${query}` : ''}`;
    let response: Response;
    try {
      response = await this.request(url, {
        headers: { authorization: `Bearer ${bearer}` },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // The error may carry the address, and with it the token: dropped.
      return { kind: 'unreachable' };
    }
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return isRecord(body) ? { kind: 'ok', body } : { kind: 'unreachable' };
    return { kind: classify(response.status, body) };
  }
}
