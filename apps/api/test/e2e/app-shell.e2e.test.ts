import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('application shell', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('reports liveness without a version prefix', async () => {
    const response = await request(testApp.server).get('/health/live');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('answers an unknown route with a 404 problem document', async () => {
    const response = await request(testApp.server).get('/api/v1/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.body).toMatchObject({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      instance: '/api/v1/does-not-exist',
    });
    expect(response.body.requestId).toEqual(expect.any(String));
  });

  it('echoes a caller-supplied X-Request-Id and reports it in the problem document', async () => {
    const response = await request(testApp.server)
      .get('/api/v1/does-not-exist')
      .set('X-Request-Id', 'req-123');

    expect(response.headers['x-request-id']).toBe('req-123');
    expect(response.body.requestId).toBe('req-123');
  });

  it('generates a request id when the caller sends none or an unsafe one', async () => {
    const none = await request(testApp.server).get('/health/live');
    const unsafe = await request(testApp.server)
      .get('/health/live')
      .set('X-Request-Id', 'x'.repeat(300));

    expect(none.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(unsafe.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('sends security headers and hides the framework', async () => {
    const response = await request(testApp.server).get('/health/live');

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('leaves HTTPS enforcement to whatever terminates TLS', async () => {
    const response = await request(testApp.server).get('/health/live');

    // Sent over plain HTTP, these would tell a browser to fetch the API docs' assets over HTTPS.
    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });

  it('allows cross-origin requests only from configured origins', async () => {
    const allowed = await request(testApp.server)
      .get('/health/live')
      .set('Origin', 'http://localhost:5173');
    const other = await request(testApp.server)
      .get('/health/live')
      .set('Origin', 'https://evil.example');

    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-expose-headers']).toContain('Idempotency-Replayed');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('bounds how long a slow client can hold a connection', () => {
    expect(testApp.server.requestTimeout).toBe(30_000);
    expect(testApp.server.headersTimeout).toBe(15_000);
    // Longer than a typical 60 s load-balancer idle timeout, so the balancer closes first.
    expect(testApp.server.keepAliveTimeout).toBeGreaterThan(60_000);
  });

  it('rejects a JSON body over 16 kB with 413', async () => {
    const response = await request(testApp.server)
      .post('/api/v1/bookings')
      .send({ padding: 'x'.repeat(20_000) });

    expect(response.status).toBe(413);
    expect(response.body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(response.body.detail).toBe('The request body is too large.');
    expect(response.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers['x-request-id']).toBe(response.body.requestId);
  });

  it('rejects malformed JSON with 400', async () => {
    const response = await request(testApp.server)
      .post('/api/v1/bookings')
      .set('Content-Type', 'application/json')
      .set('X-Request-Id', 'req-456')
      .send('{"items": ');

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('BAD_REQUEST');
    // A fixed explanation, not the JSON parser's own message.
    expect(response.body.detail).toBe('The request body could not be parsed.');
    expect(response.body.requestId).toBe('req-456');
    expect(response.headers['x-request-id']).toBe('req-456');
  });
});
