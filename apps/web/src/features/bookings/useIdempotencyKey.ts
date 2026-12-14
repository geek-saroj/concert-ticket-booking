import { useCallback, useRef } from 'react';

interface KeyedOrder {
  fingerprint: string;
  key: string;
}

/**
 * Gives each distinct order one Idempotency-Key. Submitting the same order again
 * (a retry after a timeout, an impatient second click) reuses the key, so the
 * server recognises the retry and returns the booking it already made. A changed
 * order, or `reset()` after success, gets a fresh key.
 */
export function useIdempotencyKey() {
  const lastOrder = useRef<KeyedOrder | null>(null);

  const keyFor = useCallback((fingerprint: string): string => {
    if (lastOrder.current?.fingerprint !== fingerprint) {
      lastOrder.current = { fingerprint, key: crypto.randomUUID() };
    }
    return lastOrder.current.key;
  }, []);

  const reset = useCallback(() => {
    lastOrder.current = null;
  }, []);

  return { keyFor, reset };
}
