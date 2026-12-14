import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '../support/test-app.js';

describe('API documentation', () => {
  it('serves an OpenAPI document describing the versioned routes when enabled', async () => {
    const testApp = await createTestApp({ env: { API_DOCS_ENABLED: true } });

    const response = await request(testApp.server).get('/api/docs-json');
    await testApp.close();

    expect(response.status).toBe(200);
    expect(response.body.info.title).toBe('Ticket Booking API');
    expect(Object.keys(response.body.paths)).toEqual(
      expect.arrayContaining([
        '/api/v1/events',
        '/api/v1/events/{eventId}',
        '/api/v1/events/{eventId}/availability',
      ]),
    );
    const detail = response.body.paths['/api/v1/events/{eventId}'].get;
    expect(detail.responses['200'].content['application/json'].schema).toBeDefined();
    // Health and metrics are for the platform, not for API consumers, and the public proxy does not route them.
    expect(Object.keys(response.body.paths).filter((path) => !path.startsWith('/api/v1/'))).toEqual(
      [],
    );
  });

  it('is not exposed unless explicitly enabled', async () => {
    const testApp = await createTestApp();

    const response = await request(testApp.server).get('/api/docs-json');
    await testApp.close();

    expect(response.status).toBe(404);
  });
});
