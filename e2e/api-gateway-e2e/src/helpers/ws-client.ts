import { createClient } from 'graphql-ws';
import WebSocket from 'ws';

const WS_URL =
  process.env.WS_URL ?? `ws://localhost:${process.env.E2E_API_PORT ?? '3004'}/api/graphql`;
const API_URL =
  process.env.API_URL ?? `http://localhost:${process.env.E2E_API_PORT ?? '3004'}/api/graphql`;
// Strip `/graphql` (with or without trailing slash) to get the API base.
const API_BASE = API_URL.replace(/\/graphql\/?$/, '');

/**
 * Exchange a JWT access token for a single-use WebSocket ticket.
 *
 * The server rejects WebSocket `connection_init` payloads that use
 * `Authorization: Bearer ...`; it expects `connectionParams.ticket` — a
 * random UUID that the auth module stored in Redis under
 * `ws-ticket:<uuid>` for 30 seconds. The ticket is deleted on first use.
 *
 * Endpoint: `GET /api/auth/ws-ticket`, auth via `Authorization: Bearer <token>`.
 */
export async function exchangeWsTicket(token: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/ws-ticket`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Failed to exchange ws-ticket: HTTP ${res.status} ${res.statusText} — ${body}`);
  }
  const { ticket } = (await res.json()) as { ticket: string };
  if (!ticket) throw new Error('ws-ticket response missing `ticket` field');
  return ticket;
}

/**
 * Subscribe to a GraphQL subscription and resolve with the first received event.
 * Automatically cleans up after receiving one event or on timeout.
 *
 * Handles the ws-ticket exchange transparently — callers pass an access token
 * and this helper fetches a single-use ticket before opening the WebSocket.
 */
export async function subscribeOnce<T>(
  query: string,
  variables: Record<string, unknown>,
  token: string,
  timeoutMs = 5000,
): Promise<T> {
  const ticket = await exchangeWsTicket(token);

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Subscription timeout')), timeoutMs);

    const client = createClient({
      url: WS_URL,
      webSocketImpl: WebSocket,
      connectionParams: { ticket },
      // The server deletes the ticket on first use — the client must not
      // attempt to silently reconnect with the same (now-invalid) ticket.
      retryAttempts: 0,
    });

    const unsubscribe = client.subscribe(
      { query, variables },
      {
        next: (message) => {
          clearTimeout(timer);
          unsubscribe();
          client.dispose();
          // graphql-ws delivers `{ data?, errors?, extensions? }`. If the
          // subscription resolver or any field resolver threw, `errors` is
          // set and `data` is null — we must surface that instead of
          // silently resolving to `undefined`.
          if (message.errors && message.errors.length > 0) {
            reject(new Error(`Subscription returned errors: ${JSON.stringify(message.errors)}`));
            return;
          }
          if (message.data === null || message.data === undefined) {
            reject(new Error(`Subscription returned empty data: ${JSON.stringify(message)}`));
            return;
          }
          resolve(message.data as T);
        },
        error: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        complete: () => {},
      },
    );
  });
}

/**
 * Like `subscribeOnce`, but skips events until `matches` accepts one. For feeds where other
 * specs running in parallel can push unrelated events to the same user.
 */
export async function subscribeUntil<T>(
  query: string,
  variables: Record<string, unknown>,
  token: string,
  matches: (data: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  const ticket = await exchangeWsTicket(token);

  return new Promise<T>((resolve, reject) => {
    const client = createClient({
      url: WS_URL,
      webSocketImpl: WebSocket,
      connectionParams: { ticket },
      retryAttempts: 0,
    });
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      unsubscribe();
      client.dispose();
      settle();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error('Subscription timeout: no matching event'))),
      timeoutMs,
    );

    const unsubscribe = client.subscribe(
      { query, variables },
      {
        next: (message) => {
          if (message.errors && message.errors.length > 0) {
            const errors = message.errors;
            finish(() =>
              reject(new Error(`Subscription returned errors: ${JSON.stringify(errors)}`)),
            );
            return;
          }
          if (message.data === null || message.data === undefined) {
            finish(() =>
              reject(new Error(`Subscription returned empty data: ${JSON.stringify(message)}`)),
            );
            return;
          }
          const data = message.data as T;
          if (matches(data)) finish(() => resolve(data));
        },
        error: (err) => finish(() => reject(err)),
        complete: () => {},
      },
    );
  });
}

/**
 * Keeps every event of a subscription, to prove that some never arrive. Send a marker event the
 * subscriber must receive and wait for it with `until`; then send a second one and wait again, so
 * an event that was still under way behind the first marker has arrived too. Read `received()`.
 */
export function collectEvents<T>(
  query: string,
  token: string,
  variables: Record<string, unknown> = {},
) {
  const events: T[] = [];
  let close: () => void = () => {};
  let wake: () => void = () => {};
  let failure: Error | null = null;

  const ready = exchangeWsTicket(token).then((ticket) => {
    const client = createClient({
      url: WS_URL,
      webSocketImpl: WebSocket,
      connectionParams: { ticket },
      retryAttempts: 0,
    });
    const unsubscribe = client.subscribe(
      { query, variables },
      {
        next: (message) => {
          if (message.errors?.length) failure = new Error(JSON.stringify(message.errors));
          else if (message.data) events.push(message.data as T);
          wake();
        },
        error: (err) => {
          failure = err instanceof Error ? err : new Error(JSON.stringify(err));
          wake();
        },
        complete: () => {},
      },
    );
    close = () => {
      unsubscribe();
      client.dispose();
    };
  });

  return {
    ready,
    received: () => [...events],
    /** Waits until an event that `matches` has arrived. */
    until: (matches: (event: T) => boolean, timeoutMs = 5000) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Subscription timeout: no matching event')),
          timeoutMs,
        );
        wake = () => {
          if (!failure && !events.some(matches)) return;
          clearTimeout(timer);
          if (failure) reject(failure);
          else resolve();
        };
        wake();
      }),
    close: () => close(),
  };
}

export type WsConnectOutcome = { acknowledged: true } | { acknowledged: false; closeCode: number };

function closeCodeOf(event: unknown): number {
  if (typeof event === 'object' && event !== null && 'code' in event) {
    const { code } = event;
    if (typeof code === 'number') return code;
  }
  throw new Error(`WebSocket closed without a close code: ${JSON.stringify(event)}`);
}

/** Opens one connection with the given `connection_init` payload and reports whether the server acknowledged it. */
export function connectWithParams(
  connectionParams: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<WsConnectOutcome> {
  return new Promise<WsConnectOutcome>((resolve, reject) => {
    const client = createClient({
      url: WS_URL,
      webSocketImpl: WebSocket,
      connectionParams,
      lazy: false,
      retryAttempts: 0,
      onNonLazyError: () => {},
      on: {
        connected: () => {
          clearTimeout(timer);
          resolve({ acknowledged: true });
          client.dispose();
        },
        closed: (event) => {
          clearTimeout(timer);
          try {
            resolve({ acknowledged: false, closeCode: closeCodeOf(event) });
          } catch (err) {
            reject(err);
          }
        },
      },
    });
    const timer = setTimeout(() => {
      client.dispose();
      reject(new Error('WebSocket connection attempt timed out'));
    }, timeoutMs);
  });
}
