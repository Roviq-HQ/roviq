import { useDebounce } from '@roviq/ui';
import { useEffect, useEffectEvent, useRef, useState } from 'react';

/**
 * A typed list filter kept in the link: the link follows 300 ms after the last key, the box
 * follows the link. Binding the box to the link directly loses keys typed while it updates.
 */
export function useTypedFilter(value: string | null, onChange: (value: string | null) => void) {
  const [typed, setTyped] = useState(value ?? '');
  const debounced = useDebounce(typed, 300);
  const sent = useRef(value ?? '');
  const send = useEffectEvent(onChange);

  useEffect(() => {
    if (debounced === sent.current) return;
    sent.current = debounced;
    send(debounced || null);
  }, [debounced]);

  useEffect(() => {
    const next = value ?? '';
    if (next === sent.current) return;
    sent.current = next;
    setTyped(next);
  }, [value]);

  return [typed, setTyped] as const;
}
