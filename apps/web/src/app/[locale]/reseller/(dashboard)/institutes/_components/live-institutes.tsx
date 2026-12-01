'use client';

import { useRefetchAfterEvent } from '@web/hooks/use-refetch-after-event';
import * as React from 'react';
import { useResellerInstituteEvents } from '../use-institute-events';

type Refresh = () => void;

const Listeners = React.createContext<Set<Refresh> | null>(null);

/** One pair of live subscriptions for every institute list inside. */
export function LiveInstitutes({ children }: { children: React.ReactNode }) {
  const [listeners] = React.useState(() => new Set<Refresh>());
  const refetch = useRefetchAfterEvent();
  useResellerInstituteEvents(() => {
    for (const refresh of listeners) refresh();
    refetch('ResellerGroupPages', 'ResellerGroupDetail');
  });
  return <Listeners value={listeners}>{children}</Listeners>;
}

/** Runs `refresh` after an institute was added or changed its status. */
export function useLiveRefresh(refresh: Refresh) {
  const listeners = React.use(Listeners);
  const latest = React.useEffectEvent(refresh);
  React.useEffect(() => {
    if (!listeners) return;
    const listener = () => latest();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listeners]);
}
