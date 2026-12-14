import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeoutError, withTimeout } from './with-timeout.js';

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves with the value of an operation that finishes in time', async () => {
    await expect(withTimeout(Promise.resolve(42), 1_000, 'lookup')).resolves.toBe(42);
  });

  it('passes through the error of an operation that fails in time', async () => {
    const failed = Promise.reject(new Error('boom'));

    await expect(withTimeout(failed, 1_000, 'lookup')).rejects.toThrow('boom');
  });

  it('rejects with a TimeoutError naming the operation once the deadline passes', async () => {
    const never = new Promise<never>(() => undefined);

    const result = withTimeout(never, 3_000, 'payment charge');
    const assertion = expect(result).rejects.toThrow(
      new TimeoutError('payment charge timed out after 3000 ms'),
    );
    await vi.advanceTimersByTimeAsync(3_000);

    await assertion;
  });

  it('leaves no timer behind once the operation settles', async () => {
    await withTimeout(Promise.resolve('done'), 1_000, 'lookup');

    expect(vi.getTimerCount()).toBe(0);
  });
});
