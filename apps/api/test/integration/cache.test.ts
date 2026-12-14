import { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CacheService } from '../../src/infrastructure/cache/cache.service.js';
import { REDIS } from '../../src/infrastructure/cache/cache-client.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

const KEY = 'test:cache:value';
const UNREACHABLE_REDIS = 'redis://127.0.0.1:1';

describe('cache against real Redis', () => {
  let testApp: TestApp | undefined;

  afterEach(async () => {
    await testApp?.close();
    testApp = undefined;
  });

  it('stores a loaded value in Redis with an expiry and serves it from there', async () => {
    testApp = await createTestApp();
    const cache = testApp.app.get(CacheService);
    const redis = testApp.app.get<Redis>(REDIS);
    await redis.del(KEY);
    let loads = 0;
    const load = () => {
      loads += 1;
      return Promise.resolve({ available: 3 });
    };

    const first = await cache.getOrLoad(KEY, 5, load);
    const second = await cache.getOrLoad(KEY, 5, load);

    expect(first).toEqual({ available: 3 });
    expect(second).toEqual({ available: 3 });
    expect(loads).toBe(1);
    const ttl = await redis.ttl(KEY);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5);
  });

  it('falls back to the loader quickly when Redis is unreachable', async () => {
    testApp = await createTestApp({ env: { REDIS_URL: UNREACHABLE_REDIS } });
    const cache = testApp.app.get(CacheService);

    const startedAt = Date.now();
    const value = await cache.getOrLoad(KEY, 5, () => Promise.resolve('from the database'));

    expect(value).toBe('from the database');
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it('closes the Redis connection when the application shuts down', async () => {
    testApp = await createTestApp();
    const redis = testApp.app.get<Redis>(REDIS);
    await redis.ping();

    await testApp.close();
    testApp = undefined;

    // ioredis reports 'end' once the socket has actually closed.
    await vi.waitFor(() => {
      expect(redis.status).toBe('end');
    });
  });
});
