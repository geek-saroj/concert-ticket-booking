import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ticketTiers } from '../../src/infrastructure/database/schema.js';
import { CatalogService } from '../../src/modules/catalog/catalog.service.js';
import type { Fixture } from '../support/fixtures.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('catalog', () => {
  let testApp: TestApp;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset();
  });

  const setAvailable = (tierId: string, quantity: number) =>
    testApp.db
      .update(ticketTiers)
      .set({ availableQuantity: quantity })
      .where(eq(ticketTiers.id, tierId));

  describe('GET /api/v1/events', () => {
    it('lists concerts with their lowest ticket price', async () => {
      const response = await request(testApp.server).get('/api/v1/events');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        events: [
          {
            id: fixture.eventId,
            name: 'Test Concert',
            venue: 'Test Hall',
            startsAt: '2030-01-01T20:00:00.000Z',
            fromPriceCents: 1_000,
          },
        ],
      });
    });

    it('lets shared caches keep the catalog for the configured time', async () => {
      const response = await request(testApp.server).get('/api/v1/events');

      expect(response.headers['cache-control']).toBe('public, max-age=60');
    });
  });

  describe('GET /api/v1/events/:eventId', () => {
    it('returns the concert with its tiers at the required prices, most expensive first', async () => {
      const response = await request(testApp.server).get(`/api/v1/events/${fixture.eventId}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        id: fixture.eventId,
        name: 'Test Concert',
        venue: 'Test Hall',
        startsAt: '2030-01-01T20:00:00.000Z',
        currency: 'USD',
        maxTicketsPerTier: 8,
        tiers: [
          { id: fixture.tiers.vip.id, name: 'VIP', priceCents: 10_000, totalQuantity: 10 },
          {
            id: fixture.tiers.frontRow.id,
            name: 'Front Row',
            priceCents: 5_000,
            totalQuantity: 10,
          },
          {
            id: fixture.tiers.ga.id,
            name: 'General Admission',
            priceCents: 1_000,
            totalQuantity: 10,
          },
        ],
      });
    });

    it('answers 404 for a concert that does not exist, without a public cache header', async () => {
      const response = await request(testApp.server).get(`/api/v1/events/${randomUUID()}`);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('EVENT_NOT_FOUND');
      expect(response.headers['cache-control']).toBeUndefined();
    });

    it('rejects a malformed concert id with 400 and names the parameter', async () => {
      const response = await request(testApp.server).get('/api/v1/events/not-a-uuid');

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.errors).toEqual([
        { path: 'param.eventId', message: expect.any(String) },
      ]);
    });
  });

  describe('GET /api/v1/events/:eventId/availability', () => {
    const availabilityUrl = () => `/api/v1/events/${fixture.eventId}/availability`;

    it('reports the tickets remaining in each tier and forbids caching by clients', async () => {
      await setAvailable(fixture.tiers.vip.id, 3);

      const response = await request(testApp.server).get(availabilityUrl());

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        eventId: fixture.eventId,
        asOf: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        tiers: [
          { tierId: fixture.tiers.vip.id, availableQuantity: 3 },
          { tierId: fixture.tiers.frontRow.id, availableQuantity: 10 },
          { tierId: fixture.tiers.ga.id, availableQuantity: 10 },
        ],
      });
    });

    it('answers 404 for a concert that does not exist', async () => {
      const response = await request(testApp.server).get(
        `/api/v1/events/${randomUUID()}/availability`,
      );

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('EVENT_NOT_FOUND');
    });

    it('serves availability from the cache until it is invalidated', async () => {
      const vipAvailable = async () => {
        const response = await request(testApp.server).get(availabilityUrl());
        return response.body.tiers[0].availableQuantity as number;
      };
      expect(await vipAvailable()).toBe(10);

      await setAvailable(fixture.tiers.vip.id, 7);
      expect(await vipAvailable()).toBe(10);

      await testApp.app.get(CatalogService).invalidateAvailability([fixture.eventId]);
      expect(await vipAvailable()).toBe(7);
    });
  });

  it('keeps serving the catalog from PostgreSQL when Redis is unreachable', async () => {
    const degraded = await createTestApp({ env: { REDIS_URL: 'redis://127.0.0.1:1' } });

    const startedAt = Date.now();
    const responses = await Promise.all([
      request(degraded.server).get('/api/v1/events'),
      request(degraded.server).get(`/api/v1/events/${fixture.eventId}`),
      request(degraded.server).get(`/api/v1/events/${fixture.eventId}/availability`),
    ]);
    const elapsedMs = Date.now() - startedAt;
    await degraded.close();

    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(elapsedMs).toBeLessThan(1_000);
  });
});
