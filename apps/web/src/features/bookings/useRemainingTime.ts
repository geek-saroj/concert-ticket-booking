import { useEffect, useState } from 'react';

const TICK_MS = 1_000;

/**
 * Milliseconds left on a hold, updated every second. The server says how long
 * was left when it answered (`remainingMs`), and this counts down from the
 * moment that answer arrived (`receivedAt`). The visitor's clock only measures
 * the time since then, so it does not matter whether it is set correctly.
 */
export function useRemainingTime(remainingMs: number, receivedAt: number): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);

  // `now` is refreshed once a second, so it can be older than the latest answer.
  const elapsedMs = Math.max(0, now - receivedAt);
  return Math.max(0, remainingMs - elapsedMs);
}
