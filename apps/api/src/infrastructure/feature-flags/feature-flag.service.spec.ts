import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeCacheClient } from '../../../test/support/fake-cache-client.js';
import { FeatureFlagService } from './feature-flag.service.js';

const FLAG = 'bookings.reserve';
const FLAG_KEY = 'flag:bookings.reserve';
const REFRESH_INTERVAL_MS = 5_000;

describe('FeatureFlagService', () => {
  let redis: FakeCacheClient;
  let flags: FeatureFlagService;

  beforeEach(() => {
    vi.useFakeTimers();
    redis = new FakeCacheClient();
    flags = new FeatureFlagService(redis);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is on by default when the flag has never been set', async () => {
    await expect(flags.isEnabled(FLAG)).resolves.toBe(true);
  });

  it('is off when the flag is set to "off"', async () => {
    redis.values.set(FLAG_KEY, 'off');

    await expect(flags.isEnabled(FLAG)).resolves.toBe(false);
  });

  it.each(['OFF', ' off ', 'false', 'False', '0'])(
    'is off however an operator writes it (%j)',
    async (value) => {
      redis.values.set(FLAG_KEY, value);

      await expect(flags.isEnabled(FLAG)).resolves.toBe(false);
    },
  );

  it.each(['on', 'true', '1'])('is on when set to %j', async (value) => {
    redis.values.set(FLAG_KEY, value);

    await expect(flags.isEnabled(FLAG)).resolves.toBe(true);
  });

  it('defaults to on when Redis is unreachable, so a cache outage cannot stop sales', async () => {
    redis.failing = true;

    await expect(flags.isEnabled(FLAG)).resolves.toBe(true);
  });

  it('keeps the last known value when Redis becomes unreachable', async () => {
    redis.values.set(FLAG_KEY, 'off');
    await flags.isEnabled(FLAG);
    redis.failing = true;
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);

    await expect(flags.isEnabled(FLAG)).resolves.toBe(false);
  });

  it('reads Redis at most once per refresh interval', async () => {
    await flags.isEnabled(FLAG);
    await flags.isEnabled(FLAG);
    expect(redis.commandCount).toBe(1);

    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    await flags.isEnabled(FLAG);

    expect(redis.commandCount).toBe(2);
  });

  it('picks up a flag flipped in Redis after the refresh interval', async () => {
    await flags.isEnabled(FLAG);
    redis.values.set(FLAG_KEY, 'off');

    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);

    await expect(flags.isEnabled(FLAG)).resolves.toBe(false);
  });
});
