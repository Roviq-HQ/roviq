'use client';

import type { ApolloClient, ObservableQuery } from '@apollo/client';
import { isNetworkRequestInFlight } from '@apollo/client/utilities';
import { useApolloClient } from '@roviq/graphql';
import { useCallback, useEffect, useRef } from 'react';

type RefetchByName = (...names: string[]) => void;

/**
 * Refetches the mounted queries with the given operation names, for an event that says their data
 * changed. A query whose request is in flight is refetched once that request settles: Apollo
 * answers a refetch made earlier with the in-flight response, read before the event.
 */
export function useRefetchAfterEvent(): RefetchByName {
  const client: ApolloClient = useApolloClient();
  const waiting = useRef(new Map<ObservableQuery, () => void>());

  useEffect(() => {
    const queries = waiting.current;
    return () => {
      for (const cancel of queries.values()) cancel();
      queries.clear();
    };
  }, []);

  return useCallback(
    (...names) => {
      for (const query of client.getObservableQueries('active')) {
        if (query.queryName && names.includes(query.queryName)) {
          refetchOnceSettled(query, waiting.current);
        }
      }
    },
    [client],
  );
}

function refetchOnceSettled(query: ObservableQuery, waiting: Map<ObservableQuery, () => void>) {
  if (waiting.has(query)) return;
  if (!isNetworkRequestInFlight(query.getCurrentResult().networkStatus)) {
    // A failure reaches the screen through the query itself.
    query.refetch().catch(() => undefined);
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscription = query.subscribe((result) => {
    if (timer || isNetworkRequestInFlight(result.networkStatus)) return;
    // The result arrives before the finished request leaves Apollo's in-flight list.
    timer = setTimeout(() => {
      cancel();
      waiting.delete(query);
      // Nobody else watches it any more: its screen is gone.
      if (query.hasObservers()) refetchOnceSettled(query, waiting);
    });
  });
  function cancel() {
    clearTimeout(timer);
    subscription.unsubscribe();
  }
  waiting.set(query, cancel);
}
