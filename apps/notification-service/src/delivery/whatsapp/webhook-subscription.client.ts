const REQUEST_TIMEOUT_MS = 10_000;
/** The provider's ids are digits. */
const PROVIDER_ID = /^\d{1,32}$/;
/** The object whose changes the webhook receives. */
const WEBHOOK_OBJECT = 'whatsapp_business_account';

/** Why a call did not succeed; nothing of its body or address is kept. */
export type SubscriptionFailure = { kind: 'refused'; code: string } | { kind: 'unreachable' };

/** The app's subscription for the WhatsApp object, as the provider holds it. */
export interface AppSubscription {
  callbackUrl: string | null;
  active: boolean;
  fields: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function idOf(value: unknown): string | null {
  if (typeof value === 'string') return PROVIDER_ID.test(value) ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  return null;
}

/** A field as the provider lists it: a name, or an object with a name. */
function fieldName(value: unknown): string | null {
  if (typeof value === 'string') return value;
  return isRecord(value) && typeof value.name === 'string' ? value.name : null;
}

type Answer = { kind: 'ok'; body: Record<string, unknown> } | SubscriptionFailure;

/**
 * The provider's calls that keep the webhook subscribed (#682). Two credentials are used: the
 * app's own token (`<app id>|<app secret>`) for the app's subscription, and a sender's access
 * token for the account's. Each goes in the Authorization header or, where the provider documents
 * a form field, in the request body: never in an address. Logs nothing and keeps no address or
 * body.
 */
export class WhatsAppSubscriptionClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly request: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /** The app a number belongs to, from the number's health report. */
  async appOfNumber(
    providerNumberId: string,
    accessToken: string,
  ): Promise<{ kind: 'ok'; appId: string | null } | SubscriptionFailure> {
    const answer = await this.call('GET', [providerNumberId], accessToken, 'fields=health_status');
    if (answer.kind !== 'ok') return answer;
    const health = isRecord(answer.body.health_status) ? answer.body.health_status : null;
    const entities = health !== null && Array.isArray(health.entities) ? health.entities : [];
    for (const entity of entities) {
      if (isRecord(entity) && entity.entity_type === 'APP') {
        return { kind: 'ok', appId: idOf(entity.id) };
      }
    }
    return { kind: 'ok', appId: null };
  }

  /** The app's subscription for the WhatsApp object; null when it has none. */
  async appSubscription(
    appId: string,
    appToken: string,
  ): Promise<{ kind: 'ok'; subscription: AppSubscription | null } | SubscriptionFailure> {
    const answer = await this.call('GET', [appId, 'subscriptions'], appToken);
    if (answer.kind !== 'ok') return answer;
    const rows = Array.isArray(answer.body.data) ? answer.body.data : [];
    for (const row of rows) {
      if (!isRecord(row) || row.object !== WEBHOOK_OBJECT) continue;
      const fields = Array.isArray(row.fields) ? row.fields : [];
      return {
        kind: 'ok',
        subscription: {
          callbackUrl: typeof row.callback_url === 'string' ? row.callback_url : null,
          active: row.active === true,
          fields: fields.flatMap((f) => fieldName(f) ?? []),
        },
      };
    }
    return { kind: 'ok', subscription: null };
  }

  /** Sets the app's subscription: the provider calls the address's verification before it answers. */
  async subscribeApp(
    appId: string,
    appToken: string,
    subscription: { callbackUrl: string; verifyToken: string; fields: readonly string[] },
  ): Promise<{ kind: 'ok' } | SubscriptionFailure> {
    const form = new URLSearchParams({
      object: WEBHOOK_OBJECT,
      callback_url: subscription.callbackUrl,
      verify_token: subscription.verifyToken,
      fields: subscription.fields.join(','),
      // The documented place for the app's token on this call: a form field, not the address.
      access_token: appToken,
    });
    const answer = await this.call('POST', [appId, 'subscriptions'], null, undefined, form);
    return answer.kind === 'ok' ? { kind: 'ok' } : answer;
  }

  /** The ids of the apps subscribed to the account. */
  async accountApps(
    providerAccountId: string,
    accessToken: string,
  ): Promise<{ kind: 'ok'; appIds: string[] } | SubscriptionFailure> {
    const answer = await this.call('GET', [providerAccountId, 'subscribed_apps'], accessToken);
    if (answer.kind !== 'ok') return answer;
    const rows = Array.isArray(answer.body.data) ? answer.body.data : [];
    return {
      kind: 'ok',
      appIds: rows.flatMap((row) => {
        const app = isRecord(row) ? row.whatsapp_business_api_data : null;
        return (isRecord(app) ? idOf(app.id) : null) ?? [];
      }),
    };
  }

  /** Subscribes the token's app to the account. */
  async subscribeAccount(
    providerAccountId: string,
    accessToken: string,
  ): Promise<{ kind: 'ok' } | SubscriptionFailure> {
    const answer = await this.call('POST', [providerAccountId, 'subscribed_apps'], accessToken);
    return answer.kind === 'ok' ? { kind: 'ok' } : answer;
  }

  private async call(
    method: 'GET' | 'POST',
    path: string[],
    bearer: string | null,
    query?: string,
    form?: URLSearchParams,
  ): Promise<Answer> {
    if (!path.every((segment) => /^[a-z_]{1,32}$|^\d{1,32}$/.test(segment))) {
      return { kind: 'refused', code: 'BAD_ID' };
    }
    const url = `${this.baseUrl}/${path.join('/')}${query ? `?${query}` : ''}`;
    let response: Response;
    try {
      response = await this.request(url, {
        method,
        headers: bearer === null ? {} : { authorization: `Bearer ${bearer}` },
        ...(form ? { body: form } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // The error's message can name the address: it is not read.
      return { kind: 'unreachable' };
    }
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { kind: 'ok', body: isRecord(body) ? body : {} };
    if (response.status >= 500 || response.status === 429) return { kind: 'unreachable' };
    const error = isRecord(body) && isRecord(body.error) ? body.error : null;
    const code = error !== null && typeof error.code === 'number' ? error.code : null;
    return {
      kind: 'refused',
      code: code === null ? `HTTP_${response.status}` : `PROVIDER_${code}`,
    };
  }
}
