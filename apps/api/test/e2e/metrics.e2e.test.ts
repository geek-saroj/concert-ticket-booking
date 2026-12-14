import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('metrics', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('exposes the business counters in Prometheus text format', async () => {
    const response = await request(testApp.server).get('/metrics');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/plain/);
    for (const metric of [
      'bookings_reserved_total',
      'bookings_rejected_total',
      'bookings_confirmed_total',
      'payments_declined_total',
      'booking_holds_released_total',
      'idempotent_replays_total',
      'cache_requests_total',
      'http_request_duration_seconds',
    ]) {
      expect(response.text).toContain(`# TYPE ${metric} `);
    }
  });

  it('records each request by method, route template and status, never by raw path', async () => {
    await request(testApp.server).get('/api/v1/no-such-route/12345');
    await request(testApp.server).get('/health/live');

    const { text } = await request(testApp.server).get('/metrics');

    expect(text).toContain(
      'http_request_duration_seconds_count{method="GET",route="unmatched",status="404"} 1',
    );
    expect(text).toContain(
      'http_request_duration_seconds_count{method="GET",route="/health/live",status="200"} 1',
    );
    expect(text).not.toContain('12345');
  });
});
