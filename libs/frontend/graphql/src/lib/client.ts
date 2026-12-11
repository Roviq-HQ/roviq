import type { FieldPolicy } from '@apollo/client/cache';
import {
  ApolloClient,
  InMemoryCache,
  isReference,
  type Reference,
  type StoreObject,
} from '@apollo/client/core';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { ApolloLink } from '@apollo/client/link';
import { SetContextLink } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { HttpLink } from '@apollo/client/link/http';
import { GraphQLWsLink } from '@apollo/client/link/subscriptions';
import { getMainDefinition, relayStylePagination } from '@apollo/client/utilities';
import { OperationTypeNode } from 'graphql';
import { createClient } from 'graphql-ws';
import { from, Observable, type Subscription, switchMap } from 'rxjs';
import { reportFeatureUnavailable } from './feature-unavailable';
import type { LiveConnection } from './live-connection';
import { tagNetworkFailures } from './network-fetch';
import { LiveSessionEndedError, resolveWsConnectionParams } from './ws-ticket';

export interface ApolloClientConfig {
  httpUrl: string;
  wsUrl: string;
  getAccessToken: () => string | null;
  onAuthError: () => void;
  /** A request failed before a GraphQL response arrived (offline, server down). */
  onNetworkError: () => void;
  /** Called when a GraphQL error with code IMPERSONATION_ENDED is received. */
  onImpersonationEnded?: () => void;
  /** Called when a view-only impersonation session tried to change something. */
  onImpersonationReadOnly?: () => void;
  /** Called when the server refuses a request until the account changes its password. */
  onPasswordChangeRequired?: () => void;
  /** Base API URL for ws-ticket endpoint. If provided, uses ticket-based WS auth. */
  apiUrl?: string;
  /** Called to refresh the access token. If provided, auth errors retry once after refresh. */
  onTokenRefresh?: () => Promise<string | null>;
  /** State of the live-updates socket, shown by the app; also lets it reconnect and resume. */
  live?: LiveConnection;
}

const IMPERSONATION_TOKEN_KEY = 'roviq-impersonation-token';

/** Handle an impersonation-ended GraphQL error: clear session storage and notify. */
function handleImpersonationEnded(config: ApolloClientConfig): void {
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem(IMPERSONATION_TOKEN_KEY);
  }
  config.onImpersonationEnded?.();
}

/** Handle an auth error: attempt token refresh + retry, or call onAuthError. */
function handleAuthError(
  config: ApolloClientConfig,
  operation: Parameters<ConstructorParameters<typeof ErrorLink>[0]>[0]['operation'],
  forward: Parameters<ConstructorParameters<typeof ErrorLink>[0]>[0]['forward'],
): Observable<ApolloLink.Result> | undefined {
  if (config.onTokenRefresh) {
    // Convert the refresh promise into an Observable, then switchMap to the
    // retried operation. This ensures forward(operation) is only called after
    // the token has resolved.
    return from(config.onTokenRefresh()).pipe(
      switchMap((newToken) => {
        if (newToken) {
          operation.setContext({
            headers: {
              ...(operation.getContext().headers as Record<string, string>),
              authorization: `Bearer ${newToken}`,
            },
          });
          return forward(operation);
        }
        config.onAuthError();
        return [];
      }),
    );
  }
  config.onAuthError();
  return;
}

/** Process a single GraphQL error from the error link. Returns true if handled (stop iteration). */
function processGraphQLError(
  err: { extensions?: Record<string, unknown>; message: string },
  config: ApolloClientConfig,
  operation: Parameters<ConstructorParameters<typeof ErrorLink>[0]>[0]['operation'],
  forward: Parameters<ConstructorParameters<typeof ErrorLink>[0]>[0]['forward'],
): ReturnType<ConstructorParameters<typeof ErrorLink>[0]> | false {
  if (err.extensions?.code === 'IMPERSONATION_ENDED') {
    handleImpersonationEnded(config);
    return false;
  }
  if (err.extensions?.code === 'IMPERSONATION_READ_ONLY') {
    config.onImpersonationReadOnly?.();
    return false;
  }
  if (err.extensions?.code === 'PASSWORD_CHANGE_REQUIRED') {
    config.onPasswordChangeRequired?.();
    return false;
  }
  if (err.extensions?.code === 'FEATURE_NOT_AVAILABLE') {
    reportFeatureUnavailable();
    return false;
  }
  // SESSION_EXPIRED: the refresh token sent with a session operation was rejected.
  if (err.extensions?.code === 'UNAUTHENTICATED' || err.extensions?.code === 'SESSION_EXPIRED') {
    return handleAuthError(config, operation, forward);
  }
  return false;
}

interface CursorConnection {
  edges?: readonly (StoreObject | Reference)[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Cursor pagination for connections whose cursor travels in `filter.after`, not a top-level `after`. */
export function filterCursorPagination(): FieldPolicy<CursorConnection> {
  return {
    keyArgs: (args) => {
      const filter = isRecord(args?.filter) ? args.filter : {};
      const { after: _after, first: _first, ...rest } = filter;
      return `filter:${JSON.stringify(rest)}`;
    },
    merge(existing, incoming, { args, readField }) {
      const after = isRecord(args?.filter) ? args.filter.after : undefined;
      if (!existing || !after) return incoming;
      // A page can repeat rows the list already holds: read twice, or moved by a new row before it.
      const rowOf = (edge: StoreObject | Reference) => {
        const node = readField('node', edge);
        return isReference(node) ? node.__ref : undefined;
      };
      const edges = existing.edges ?? [];
      const held = new Set(edges.map(rowOf));
      const added = (incoming.edges ?? []).filter((edge) => {
        const row = rowOf(edge);
        return row === undefined || !held.has(row);
      });
      return { ...incoming, edges: [...edges, ...added] };
    },
  };
}

/** The app's cache: how entities are named and how the pages of each list are joined. */
export function createApolloCache(): InMemoryCache {
  return new InMemoryCache({
    typePolicies: {
      Institute: { keyFields: ['id'] },
      User: { keyFields: ['id'] },
      Student: { keyFields: ['id'] },
      Section: { keyFields: ['id'] },
      Role: { keyFields: ['id'] },
      AuditLog: { keyFields: ['id'] },
      SubscriptionPlanModel: { keyFields: ['id'] },
      SubscriptionModel: { keyFields: ['id'] },
      InvoiceModel: { keyFields: ['id'] },
      // Link rows have no `id`; without a key a refetch replaces them unmerged.
      GuardianLinkedStudentModel: { keyFields: ['linkId'] },
      StudentGuardianModel: { keyFields: ['linkId'] },
      Query: {
        fields: {
          auditLogs: relayStylePagination(['filter']),
          adminAuditLogs: relayStylePagination(['filter']),
          resellerAuditLogs: relayStylePagination(['filter']),
          subscriptions: relayStylePagination(['filter']),
          invoices: relayStylePagination(['instituteId', 'filter']),
          grievances: relayStylePagination(['filter']),
          dataErasureRequests: relayStylePagination(['filter']),
          notificationDeliveryLog: relayStylePagination(['filter']),
          adminListUsers: filterCursorPagination(),
          adminListResellers: filterCursorPagination(),
          adminListInstitutes: filterCursorPagination(),
          resellerListInstitutes: filterCursorPagination(),
          resellerListInstituteGroups: filterCursorPagination(),
          resellerListTeamMembers: filterCursorPagination(),
        },
      },
    },
  });
}

export function createApolloClient(config: ApolloClientConfig) {
  const httpLink = new HttpLink({
    uri: config.httpUrl,
    // Late-bound like Apollo's own default, so a replaced global fetch is still used.
    fetch: tagNetworkFailures((input, init) => fetch(input, init)),
  });

  const authLink = new SetContextLink((prevContext) => {
    const token = config.getAccessToken();
    return {
      headers: {
        ...prevContext.headers,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    };
  });

  const errorLink = new ErrorLink(({ error, forward, operation }) => {
    if (CombinedGraphQLErrors.is(error)) {
      for (const err of error.errors) {
        const result = processGraphQLError(err, config, operation, forward);
        if (result !== false) return result;
      }
    } else if (operation.operationType !== OperationTypeNode.MUTATION) {
      // A failed write is reported by the screen that made it; a failed read has no other message.
      config.onNetworkError();
    }
    return undefined;
  });

  const live = config.live;
  // Assigned below; the socket's `connected` event needs it to refetch after a reconnect.
  let apolloClient: ApolloClient | undefined;

  const wsClient = createClient({
    url: config.wsUrl,
    connectionParams: async () => {
      if (!config.apiUrl) return {};
      return resolveWsConnectionParams({
        apiUrl: config.apiUrl,
        getAccessToken: config.getAccessToken,
        isImpersonating: () =>
          typeof window !== 'undefined' && sessionStorage.getItem(IMPERSONATION_TOKEN_KEY) !== null,
        refreshToken: config.onTokenRefresh,
        onSessionEnded: () => {
          live?.onSessionEnded();
          config.onAuthError();
        },
        onImpersonationEnded: () => {
          live?.onSessionEnded('impersonation');
          handleImpersonationEnded(config);
        },
      });
    },
    // Pings every 30 s: a proxy closes a socket that carries nothing for its idle limit.
    keepAlive: 30_000,
    shouldRetry: shouldRetryLiveSocket,
    retryAttempts: Infinity,
    retryWait: async (retryCount) => {
      const delay = retryDelay(retryCount);
      if (live) return live.waitBeforeRetry(delay);
      await new Promise((resolve) => setTimeout(resolve, delay));
    },
    on: live
      ? liveSocketHandlers(live, () => {
          if (apolloClient) void refetchQueriesOnScreen(apolloClient);
        })
      : undefined,
  });
  live?.setTerminate(() => wsClient.terminate());

  const wsLink = live
    ? resumeAfterSessionEnd(live).concat(new GraphQLWsLink(wsClient))
    : new GraphQLWsLink(wsClient);

  const httpChain = errorLink.concat(authLink).concat(httpLink);

  const link = ApolloLink.split(
    ({ query }) => {
      const definition = getMainDefinition(query);
      return definition.kind === 'OperationDefinition' && definition.operation === 'subscription';
    },
    wsLink,
    httpChain,
  );

  const cache = createApolloCache();

  apolloClient = new ApolloClient({
    link,
    cache,
    defaultOptions: {
      watchQuery: {
        fetchPolicy: 'cache-and-network',
      },
    },
  });
  return apolloClient;
}

/**
 * The socket events that keep `live` current. After a reconnect the queries on screen are
 * refetched once (events sent while the socket was down are lost); a re-login that refetched a
 * moment ago counts as that refetch.
 */
export function liveSocketHandlers(
  live: LiveConnection,
  refetchOnScreen: () => void,
): {
  connecting: () => void;
  connected: (socket: unknown, payload: unknown, wasRetry: boolean) => void;
  closed: (event: unknown) => void;
} {
  return {
    connecting: () => live.onConnecting(),
    connected: (_socket, _payload, wasRetry) => {
      const before = live.getSnapshot().status;
      live.onConnected();
      const missedEvents =
        wasRetry || before === 'reconnecting' || before === 'offline' || before === 'stopped';
      if (missedEvents && live.claimRefetch()) refetchOnScreen();
    },
    closed: (event) => live.onClosed(closeCode(event)),
  };
}

/** Keeps `live` in step with the browser's connectivity; returns a function that stops it. */
export function bindBrowserConnectivity(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  live: LiveConnection,
): () => void {
  const goOffline = () => {
    live.setOnline(false);
    // A dead socket can look open for minutes; dropping it starts the retries at once.
    live.terminate();
  };
  const goOnline = () => live.setOnline(true);
  target.addEventListener('offline', goOffline);
  target.addEventListener('online', goOnline);
  return () => {
    target.removeEventListener('offline', goOffline);
    target.removeEventListener('online', goOnline);
  };
}

/**
 * Refetches the active queries, except a list the person has already paged past its first page:
 * refetching its first page would drop the pages below and lose their place.
 */
export function refetchQueriesOnScreen(client: ApolloClient) {
  return client.refetchQueries({
    include: 'active',
    onQueryUpdated: (query) => !loadedPastFirstPage(query.variables, query.getCurrentResult().data),
  });
}

export function loadedPastFirstPage(variables: unknown, data: unknown): boolean {
  const first = pageSize(variables);
  if (first === undefined) return false;
  return longestEdges(data) > first;
}

function pageSize(variables: unknown): number | undefined {
  if (!isRecord(variables)) return undefined;
  if (typeof variables.first === 'number') return variables.first;
  if (isRecord(variables.filter) && typeof variables.filter.first === 'number') {
    return variables.filter.first;
  }
  return undefined;
}

function longestEdges(value: unknown, depth = 0): number {
  if (!isRecord(value) || depth > 4) return 0;
  let longest = Array.isArray(value.edges) ? value.edges.length : 0;
  for (const child of Object.values(value))
    longest = Math.max(longest, longestEdges(child, depth + 1));
  return longest;
}

/**
 * Backoff before the next socket attempt: doubling up to 30 s, with half of it random so the
 * tabs of a whole institute do not reconnect at the same moment after a server restart.
 */
export function retryDelay(retryCount: number, random: () => number = Math.random): number {
  const ceiling = Math.min(1000 * 2 ** retryCount, 30_000);
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

/** A socket is retried unless the session is over: asking again would only be refused. */
export function shouldRetryLiveSocket(errOrCloseEvent: unknown): boolean {
  return !(errOrCloseEvent instanceof LiveSessionEndedError);
}

function closeCode(event: unknown): number | undefined {
  return typeof event === 'object' &&
    event !== null &&
    'code' in event &&
    typeof event.code === 'number'
    ? event.code
    : undefined;
}

/**
 * A subscription whose socket gave up (the session ended, or graphql-ws met a close code it does
 * not retry) is held, not failed: the screen keeps its data, and the next sign-in or a manual
 * Reconnect starts it again. A GraphQL error from the server still reaches the screen.
 */
export function resumeAfterSessionEnd(live: LiveConnection): ApolloLink {
  return new ApolloLink(
    (operation, forward) =>
      new Observable<ApolloLink.Result>((observer) => {
        let inner: Subscription | undefined;
        let forget: (() => void) | undefined;
        const start = () => {
          // Connecting now would only be refused again; wait for the next sign-in.
          if (live.isSessionEnded()) {
            forget = live.holdUntilResume(start);
            return;
          }
          inner = forward(operation).subscribe({
            next: (value) => observer.next(value),
            error: (err: unknown) => {
              // A GraphQL error is the server refusing this operation: the screen shows it.
              if (CombinedGraphQLErrors.is(err) && !live.isSessionEnded()) {
                observer.error(err);
                return;
              }
              if (!live.isSessionEnded()) live.onGaveUp();
              forget = live.holdUntilResume(start);
            },
            complete: () => observer.complete(),
          });
        };
        start();
        return () => {
          inner?.unsubscribe();
          forget?.();
        };
      }),
  );
}
