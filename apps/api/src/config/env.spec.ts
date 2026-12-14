import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const required = {
  DATABASE_URL: 'postgres://user:secret@localhost:5432/ticketing',
  REDIS_URL: 'redis://localhost:6379',
};

describe('parseEnv', () => {
  it('rejects a missing DATABASE_URL and names the variable', () => {
    expect(() => parseEnv({ REDIS_URL: required.REDIS_URL })).toThrow(/DATABASE_URL/);
  });

  it('coerces numeric strings to numbers', () => {
    const env = parseEnv({ ...required, PORT: '8081', DB_POOL_MAX: '25' });

    expect(env.PORT).toBe(8081);
    expect(env.DB_POOL_MAX).toBe(25);
  });

  it('rejects a value that is not a number where one is required', () => {
    expect(() => parseEnv({ ...required, PORT: 'eighty' })).toThrow(/PORT/);
  });

  it('applies the documented defaults', () => {
    expect(parseEnv(required)).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      DB_POOL_MAX: 10,
      DB_STATEMENT_TIMEOUT_MS: 5000,
      DB_LOCK_TIMEOUT_MS: 3000,
      REDIS_COMMAND_TIMEOUT_MS: 150,
      AVAILABILITY_CACHE_TTL_SECONDS: 5,
      HOLD_TTL_SECONDS: 300,
      HOLD_SWEEP_INTERVAL_MS: 5000,
      MAX_TICKETS_PER_TIER: 8,
      API_DOCS_ENABLED: false,
    });
  });

  it('splits CORS_ORIGINS into a trimmed list', () => {
    const env = parseEnv({ ...required, CORS_ORIGINS: 'https://a.example, https://b.example' });

    expect(env.CORS_ORIGINS).toEqual(['https://a.example', 'https://b.example']);
  });

  it('parses boolean flags from strings', () => {
    expect(parseEnv({ ...required, API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED).toBe(true);
    expect(parseEnv({ ...required, API_DOCS_ENABLED: 'false' }).API_DOCS_ENABLED).toBe(false);
  });

  it('does not echo secret values in the error message', () => {
    const parse = () => parseEnv({ DATABASE_URL: required.DATABASE_URL, PORT: 'eighty' });

    expect(parse).toThrow(/REDIS_URL/);
    expect(parse).not.toThrow(/secret/);
  });
});
