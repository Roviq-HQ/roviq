/**
 * A stand-in for the WhatsApp provider's API at the HTTP boundary: the `request` function the
 * provider client is given. Answers in the provider's shapes, including the error bodies seen
 * from the real API, each carrying `PROVIDER_BODY_MARKER` so a spec can prove no body leaks.
 */
export const FAKE_PROVIDER_BASE = 'https://graph.example.test/v99.0';
export const PROVIDER_BODY_MARKER = 'provider-body-marker';
export const MANAGEMENT = 'whatsapp_business_management';
export const MESSAGING = 'whatsapp_business_messaging';

export interface FakeNumber {
  id: string;
  display: string;
  verifiedName?: string;
  /** The number's health answer lists no account entity. */
  healthWithoutAccount?: boolean;
  /** The provider's messaging limit for the number; absent: the field is refused. */
  limitTier?: string;
}

export interface FakeAccount {
  name: string;
  /** `denied`: the token sees the account but may not list its templates. */
  templates: 'ok' | 'denied';
  numbers: FakeNumber[];
}

export interface FakeToken {
  /** Granted permissions; `refused` answers like a token that may not list its own. */
  permissions: string[] | 'refused';
  /**
   * What self-inspection lists; `refused`: refused to the token itself, while the app token
   * sees its accounts.
   */
  inspect: string[] | 'refused';
  accounts: Record<string, FakeAccount>;
}

export interface FakeProviderState {
  tokens: Map<string, FakeToken>;
  /** Ids of businesses (not WhatsApp accounts): `message_templates` is a nonexisting field. */
  businessIds: Set<string>;
  /** `<app id>|<app secret>`: may inspect any token. */
  appToken: string | null;
  /** Every token starting with this is answered by a network failure. */
  downPrefix: string;
  /** Asked for a token not in `tokens`: lets a spec answer for tokens it makes up. */
  resolveToken?: (token: string) => FakeToken | undefined;
}

export interface SeenRequest {
  url: string;
  authorization: string | null;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function providerError(status: number, code: number, message: string, subcode?: number) {
  return json(status, {
    error: {
      message: `${message} ${PROVIDER_BODY_MARKER}`,
      type: 'OAuthException',
      code,
      ...(subcode !== undefined && { error_subcode: subcode }),
      fbtrace_id: PROVIDER_BODY_MARKER,
    },
  });
}

const invalidToken = () =>
  providerError(401, 190, 'Invalid OAuth access token - Cannot parse access token');

function headerOf(init: RequestInit | undefined): string | null {
  const headers = new Headers(init?.headers);
  return headers.get('authorization');
}

export function emptyProviderState(): FakeProviderState {
  return { tokens: new Map(), businessIds: new Set(), appToken: null, downPrefix: 'down-' };
}

function phoneNumbers(id: string, account: FakeAccount, url: URL, bearer: string): Response {
  const limit = Number(url.searchParams.get('limit') ?? '25');
  const start = Number(url.searchParams.get('after') ?? '0');
  const page = account.numbers.slice(start, start + limit);
  const more = start + limit < account.numbers.length;
  return json(200, {
    data: page.map((n) => ({
      id: n.id,
      display_phone_number: n.display,
      ...(n.verifiedName !== undefined && { verified_name: n.verifiedName }),
      quality_rating: 'GREEN',
    })),
    paging: {
      cursors: { before: String(start), after: String(start + limit) },
      // The provider's own next link carries the token in its query: never followed.
      ...(more && {
        next: `${FAKE_PROVIDER_BASE}/${id}/phone_numbers?access_token=${bearer}&after=${start + limit}`,
      }),
    },
  });
}

const unsupported = (id: string) =>
  providerError(400, 100, `Unsupported get request. Object with ID '${id}'`, 33);
const nonexistingField = (edge: string) =>
  providerError(400, 100, `(#100) Tried accessing nonexisting field (${edge})`);

export function fakeWhatsAppProvider(state: FakeProviderState) {
  const seen: SeenRequest[] = [];
  const tokenOf = (token: string) => state.tokens.get(token) ?? state.resolveToken?.(token);

  function debugToken(url: URL, bearer: string): Response {
    const inspected = url.searchParams.get('input_token') ?? '';
    const isApp = state.appToken !== null && bearer === state.appToken;
    if (!isApp && bearer !== inspected) return invalidToken();
    const token = tokenOf(inspected);
    if (!token) return isApp ? json(200, { data: { is_valid: false } }) : invalidToken();
    if (!isApp && token.inspect === 'refused') {
      return providerError(400, 100, '(#100) You must provide an app access token');
    }
    // The app token sees what the token itself may not: its accounts.
    const ids = token.inspect === 'refused' ? Object.keys(token.accounts) : token.inspect;
    return json(200, {
      data: {
        is_valid: true,
        type: 'SYSTEM_USER',
        granular_scopes: [
          { scope: MANAGEMENT, target_ids: ids },
          { scope: MESSAGING, target_ids: ids },
        ],
      },
    });
  }

  function permissions(token: FakeToken): Response {
    if (token.permissions === 'refused') return nonexistingField('permissions');
    return json(200, {
      data: token.permissions.map((permission) => ({ permission, status: 'granted' })),
    });
  }

  /** The number's health answer: the nodes a message from it passes through, with their ids. */
  function numberHealth(token: FakeToken, id: string): Response | null {
    for (const [accountId, account] of Object.entries(token.accounts)) {
      const number = account.numbers.find((n) => n.id === id);
      if (!number) continue;
      const entity = (entity_type: string, entityId: string) => ({
        entity_type,
        id: entityId,
        can_send_message: 'AVAILABLE',
      });
      return json(200, {
        id,
        health_status: {
          can_send_message: 'AVAILABLE',
          entities: [
            entity('PHONE_NUMBER', id),
            ...(number.healthWithoutAccount ? [] : [entity('WABA', accountId)]),
            entity('BUSINESS', '900000000000001'),
            entity('APP', '900000000000002'),
          ],
        },
      });
    }
    return null;
  }

  /** A field asked of one number: its messaging limit, or its health with the account in it. */
  function numberField(token: FakeToken, id: string, fields: string | null): Response | null {
    if (fields === 'whatsapp_business_manager_messaging_limit') {
      const number = Object.values(token.accounts)
        .flatMap((a) => a.numbers)
        .find((n) => n.id === id);
      return number?.limitTier === undefined
        ? nonexistingField(fields)
        : json(200, { id, whatsapp_business_manager_messaging_limit: number.limitTier });
    }
    if (fields !== 'health_status') return null;
    // A business or an account has no such field; an id the token cannot see is unsupported.
    const health = numberHealth(token, id);
    if (health) return health;
    return token.accounts[id] || state.businessIds.has(id)
      ? nonexistingField(fields)
      : unsupported(id);
  }

  function node(token: FakeToken, id: string, edge: string | undefined, url: URL, bearer: string) {
    const account = token.accounts[id];
    if (edge === undefined) {
      const field = numberField(token, id, url.searchParams.get('fields'));
      if (field) return field;
      if (account) return json(200, { id, name: account.name });
      return state.businessIds.has(id) ? json(200, { id, name: 'A business' }) : unsupported(id);
    }
    if (state.businessIds.has(id)) return nonexistingField(edge);
    if (!account) return unsupported(id);
    if (edge === 'message_templates') {
      return account.templates === 'denied'
        ? providerError(403, 200, '(#200) Permissions error')
        : json(200, { data: [] });
    }
    if (edge === 'phone_numbers') return phoneNumbers(id, account, url, bearer);
    return nonexistingField(edge);
  }

  const request: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    );
    const authorization = headerOf(init);
    seen.push({ url: url.toString(), authorization });
    if (!url.toString().startsWith(`${FAKE_PROVIDER_BASE}/`)) {
      throw new TypeError('fake provider: unexpected host');
    }
    const bearer = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (bearer.startsWith(state.downPrefix)) throw new TypeError('fetch failed');
    const path = url.pathname.slice(new URL(FAKE_PROVIDER_BASE).pathname.length + 1).split('/');
    if (path.join('/') === 'debug_token') return debugToken(url, bearer);

    const token = tokenOf(bearer);
    if (!token) return invalidToken();
    if (path.join('/') === 'me/permissions') return permissions(token);
    const [id, edge] = path;
    if (id === undefined || !/^\d+$/.test(id) || path.length > 2) {
      return providerError(400, 100, 'Unknown path components');
    }
    return node(token, id, edge, url, bearer);
  };

  return { request, seen };
}
