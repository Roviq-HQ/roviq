'use client';

import { useRefetchAfterEvent } from '@web/hooks/use-refetch-after-event';
import * as React from 'react';
import { useResellerInstituteEvents } from '../use-institute-events';

const Listeners = React.createContext<Set<() => void> | null>(null);

/** One pair of live subscriptions for every list inside. */
export function LiveInstitutes({ children }: { children: React.ReactNode }) {
  const [listeners] = React.useState(() => new Set<() => void>());
  const refetch = useRefetchAfterEvent();
  useResellerInstituteEvents(() => {
    for (const notify of listeners) notify();
    refetch('ResellerGroupDetail');
  });
  return <Listeners value={listeners}>{children}</Listeners>;
}

/**
 * Runs `refresh` after an institute was added or changed its status. One run at a time: pages of
 * two runs would mix. Events during a run are answered by one more run after it.
 */
export function useLiveRefresh(refresh: () => Promise<void>) {
  const listeners = React.use(Listeners);
  const latest = React.useEffectEvent(refresh);
  React.useEffect(() => {
    if (!listeners) return;
    let running = false;
    let missed = false;
    const run = async () => {
      running = true;
      do {
        missed = false;
        // A failed run leaves the rows as they are; the live-updates banner names a lost connection.
        await latest().catch(() => undefined);
      } while (missed && listeners.has(notify));
      running = false;
    };
    const notify = () => {
      if (running) missed = true;
      else void run();
    };
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  }, [listeners]);
}
