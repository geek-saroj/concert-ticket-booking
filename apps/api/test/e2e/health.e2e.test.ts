import type { Pool } from 'pg';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { PG_POOL } from '../../src/infrastructure/database/database.types.js';
import { createTestApp } from '../support/test-app.js';

describe('readiness', () => {
  it('reports ready when PostgreSQL answers', async () => {
    const testApp = await createTestApp();

    const response = await request(testApp.server).get('/health/ready');
    await testApp.close();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', checks: { database: 'up', cache: 'up' } });
  });

  it('stays ready, reporting the cache as degraded, when Redis is unreachable', async () => {
    const testApp = await createTestApp({ env: { REDIS_URL: 'redis://127.0.0.1:1' } });

    const response = await request(testApp.server).get('/health/ready');
    await testApp.close();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', checks: { database: 'up', cache: 'degraded' } });
  });

  it('reports not ready, without hanging, when PostgreSQL is unreachable', async () => {
    const testApp = await createTestApp({
      env: {
        DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none',
        DB_CONNECTION_TIMEOUT_MS: 300,
      },
    });

    const startedAt = Date.now();
    const response = await request(testApp.server).get('/health/ready');
    await testApp.close();

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ status: 'unavailable', checks: { database: 'down' } });
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it('closes the connection pool when the application shuts down', async () => {
    const testApp = await createTestApp();
    const pool = testApp.app.get<Pool>(PG_POOL);

    await testApp.close();

    expect(pool.ended).toBe(true);
  });

  it('gives database calls a client-side deadline and keeps connections alive', async () => {
    const testApp = await createTestApp({ env: { DB_STATEMENT_TIMEOUT_MS: 5_000 } });
    const { options } = testApp.app.get<Pool>(PG_POOL);
    await testApp.close();

    // The server enforces statement_timeout; this covers a connection that stops answering at all.
    expect(options).toMatchObject({
      statement_timeout: 5_000,
      query_timeout: 6_000,
      keepAlive: true,
    });
  });
});
