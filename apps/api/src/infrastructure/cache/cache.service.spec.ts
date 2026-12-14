import { beforeEach, describe, expect, it } from 'vitest';
import { MetricsService } from '../metrics/metrics.service.js';
import { CacheService } from './cache.service.js';
import { FakeCacheClient } from '../../../test/support/fake-cache-client.js';

const KEY = 'catalog:event:1:availability';
const TTL_SECONDS = 5;

describe('CacheService', () => {
  let redis: FakeCacheClient;
  let cache: CacheService;
  let loads: number;
  const load = () => {
    loads += 1;
    return Promise.resolve({ available: 7 });
  };

  beforeEach(() => {
    redis = new FakeCacheClient();
    cache = new CacheService(redis, new MetricsService());
    loads = 0;
  });

  it('loads a missing value and stores it as JSON with the requested TTL', async () => {
    const value = await cache.getOrLoad(KEY, TTL_SECONDS, load);

    expect(value).toEqual({ available: 7 });
    expect(redis.values.get(KEY)).toBe('{"available":7}');
    expect(redis.ttlSeconds.get(KEY)).toBe(TTL_SECONDS);
  });

  it('returns a cached value without calling the loader', async () => {
    await cache.getOrLoad(KEY, TTL_SECONDS, load);

    const value = await cache.getOrLoad(KEY, TTL_SECONDS, load);

    expect(value).toEqual({ available: 7 });
    expect(loads).toBe(1);
  });

  it('calls the loader once for concurrent misses on the same key', async () => {
    const values = await Promise.all(
      Array.from({ length: 20 }, () => cache.getOrLoad(KEY, TTL_SECONDS, load)),
    );

    expect(loads).toBe(1);
    expect(values).toHaveLength(20);
    expect(values.every((value) => value.available === 7)).toBe(true);
  });

  it('propagates a loader failure and retries the load on the next call', async () => {
    const failingLoad = () => Promise.reject(new Error('database down'));

    await expect(cache.getOrLoad(KEY, TTL_SECONDS, failingLoad)).rejects.toThrow('database down');
    await expect(cache.getOrLoad(KEY, TTL_SECONDS, load)).resolves.toEqual({ available: 7 });
  });

  it('still returns the loaded value when Redis fails', async () => {
    redis.failing = true;

    await expect(cache.getOrLoad(KEY, TTL_SECONDS, load)).resolves.toEqual({ available: 7 });
  });

  it('stops calling Redis once it has failed 5 times in a row, and keeps serving', async () => {
    redis.failing = true;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await cache.delete([KEY]);
    }
    const commandsBefore = redis.commandCount;

    const value = await cache.getOrLoad(KEY, TTL_SECONDS, load);

    expect(value).toEqual({ available: 7 });
    expect(redis.commandCount).toBe(commandsBefore);
  });

  it('removes deleted keys so the next read loads fresh data', async () => {
    await cache.getOrLoad(KEY, TTL_SECONDS, load);

    await cache.delete([KEY]);
    await cache.getOrLoad(KEY, TTL_SECONDS, load);

    expect(loads).toBe(2);
  });

  it('sends no command when asked to delete nothing', async () => {
    await cache.delete([]);

    expect(redis.commandCount).toBe(0);
  });

  it('does not throw when a delete fails', async () => {
    redis.failing = true;

    await expect(cache.delete([KEY])).resolves.toBeUndefined();
  });

  it('does not cache a value whose load began before the key was invalidated', async () => {
    let finishLoad: (value: { available: number }) => void = () => undefined;
    let signalLoadStarted: () => void = () => undefined;
    const loadStarted = new Promise<void>((resolve) => (signalLoadStarted = resolve));
    const staleLoad = () => {
      signalLoadStarted();
      return new Promise<{ available: number }>((resolve) => (finishLoad = resolve));
    };
    const reader = cache.getOrLoad(KEY, TTL_SECONDS, staleLoad);
    await loadStarted;

    await cache.delete([KEY]);
    finishLoad({ available: 9 });
    await reader;

    expect(redis.values.has(KEY)).toBe(false);
  });
});
