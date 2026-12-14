import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useIdempotencyKey } from './useIdempotencyKey.ts';

describe('useIdempotencyKey', () => {
  it('gives an order a UUID key', () => {
    const { result } = renderHook(() => useIdempotencyKey());

    expect(result.current.keyFor('order-a')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('gives the same order the same key every time it is submitted, across re-renders', () => {
    const { result, rerender } = renderHook(() => useIdempotencyKey());
    const first = result.current.keyFor('order-a');

    rerender();

    expect(result.current.keyFor('order-a')).toBe(first);
    expect(result.current.keyFor('order-a')).toBe(first);
  });

  it('gives a changed order a new key', () => {
    const { result } = renderHook(() => useIdempotencyKey());
    const first = result.current.keyFor('order-a');

    expect(result.current.keyFor('order-b')).not.toBe(first);
  });

  it('gives the same order a new key after a reset, so a repeat purchase is a new booking', () => {
    const { result } = renderHook(() => useIdempotencyKey());
    const first = result.current.keyFor('order-a');

    act(() => {
      result.current.reset();
    });

    expect(result.current.keyFor('order-a')).not.toBe(first);
  });
});
