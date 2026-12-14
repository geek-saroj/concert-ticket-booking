import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRemainingTime } from './useRemainingTime.ts';

interface Answer {
  remainingMs: number;
  receivedAt: number;
}

const countdownFrom = (remainingMs: number) =>
  renderHook(({ remainingMs, receivedAt }: Answer) => useRemainingTime(remainingMs, receivedAt), {
    initialProps: { remainingMs, receivedAt: Date.now() },
  });
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('useRemainingTime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down from the time that was left when the answer arrived', () => {
    const { result } = countdownFrom(10_000);

    wait(3_000);

    expect(result.current).toBe(7_000);
  });

  it('stops at zero', () => {
    const { result } = countdownFrom(2_000);

    wait(5_000);

    expect(result.current).toBe(0);
  });

  it('starts again from each new answer', () => {
    const { result, rerender } = countdownFrom(10_000);
    wait(4_000);

    rerender({ remainingMs: 290_000, receivedAt: Date.now() });

    expect(result.current).toBe(290_000);
  });

  it('never shows more time than the server reported', () => {
    // The display ticks once a second, so an answer can arrive between two ticks.
    const { result, rerender } = countdownFrom(10_000);
    wait(500);

    rerender({ remainingMs: 9_500, receivedAt: Date.now() });

    expect(result.current).toBe(9_500);
  });
});
