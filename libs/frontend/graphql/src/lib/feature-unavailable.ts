type Listener = () => void;

const listeners = new Set<Listener>();

/** Called by the error link for each FEATURE_NOT_AVAILABLE error the server returns. */
export function reportFeatureUnavailable(): void {
  for (const listener of listeners) listener();
}

/**
 * Runs `listener` whenever an operation is refused because the institute's plan no longer has a
 * paid feature, so the screen can read the institute's features again. Returns the unsubscribe.
 */
export function onFeatureUnavailable(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
