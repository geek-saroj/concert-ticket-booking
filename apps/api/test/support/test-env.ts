import { inject } from 'vitest';
import { type Env, parseEnv } from '../../src/config/env.js';

/** Environment for tests: silent logs, no background sweeper, limits high enough not to interfere. */
export function testEnv(overrides: Partial<Env> = {}): Env {
  const base = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    HOLD_SWEEP_INTERVAL_MS: '0',
    DB_CONNECTION_TIMEOUT_MS: '15000',
    RATE_LIMIT_MAX_REQUESTS: '100000',
    BOOKING_RATE_LIMIT_MAX_REQUESTS: '100000',
  });
  return { ...base, ...overrides };
}
