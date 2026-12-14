import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REDIS } from '../../src/infrastructure/cache/cache-client.js';
import { PG_POOL } from '../../src/infrastructure/database/database.types.js';
import { ALICE, aMomentLater, BOB } from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';
import { connectTestDatabase } from '../support/test-database.js';

const BOOKINGS_URL = '/api/v1/bookings';

describe('booking API', () => {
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

  const order = (quantities: { vip?: number; frontRow?: number; ga?: number }) => ({
    eventId: fixture.eventId,
    items: Object.entries(quantities).map(([tier, quantity]) => ({
      tierId: fixture.tiers[tier as keyof Fixture['tiers']].id,
      quantity,
    })),
  });

  const reserve = (body: unknown, { userId = ALICE, key = randomUUID(), app = testApp } = {}) =>
    request(app.server)
      .post(BOOKINGS_URL)
      .set('X-User-Id', userId)
      .set('Idempotency-Key', key)
      .send(body as object);

  describe('POST /api/v1/bookings', () => {
    it('holds the tickets and answers 201 with the booking and its location', async () => {
      const response = await reserve(order({ vip: 2, ga: 1 }));

      expect(response.status).toBe(201);
      expect(response.headers.location).toBe(`${BOOKINGS_URL}/${response.body.id}`);
      expect(response.body).toMatchObject({
        eventId: fixture.eventId,
        status: 'PENDING',
        totalCents: 21_000,
        currency: 'USD',
        items: [
          { tierId: fixture.tiers.vip.id, tierName: 'VIP', quantity: 2, unitPriceCents: 10_000 },
          {
            tierId: fixture.tiers.ga.id,
            tierName: 'General Admission',
            quantity: 1,
            unitPriceCents: 1_000,
          },
        ],
        confirmedAt: null,
        paymentReference: null,
        failureReason: null,
      });
      expect(Date.parse(response.body.expiresAt)).toBeGreaterThan(Date.now());
      expect(response.body.holdRemainingMs).toBeGreaterThan(295_000);
      expect(response.body.holdRemainingMs).toBeLessThanOrEqual(300_000);
    });

    it('accepts identifiers written in upper case', async () => {
      const response = await reserve(
        {
          eventId: fixture.eventId.toUpperCase(),
          items: [{ tierId: fixture.tiers.vip.id.toUpperCase(), quantity: 2 }],
        },
        { userId: ALICE.toUpperCase() },
      );

      expect(response.status).toBe(201);
      expect(response.body.items).toEqual([
        { tierId: fixture.tiers.vip.id, tierName: 'VIP', quantity: 2, unitPriceCents: 10_000 },
      ]);
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
      const read = await request(testApp.server)
        .get(`${BOOKINGS_URL}/${response.body.id.toUpperCase()}`)
        .set('X-User-Id', ALICE);
      expect(read.status).toBe(200);
    });

    it('answers a retried request with 200, the same booking and Idempotency-Replayed', async () => {
      const key = randomUUID();
      const first = await reserve(order({ vip: 1 }), { key });

      const retry = await reserve(order({ vip: 1 }), { key });

      expect(retry.status).toBe(200);
      expect(retry.headers['idempotency-replayed']).toBe('true');
      expect(retry.body).toEqual(aMomentLater(first.body));
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(9);
    });

    it('answers 409 listing every tier that is short', async () => {
      fixture = await testApp.reset({ vip: 1 });

      const response = await reserve(order({ vip: 2 }));

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        code: 'INSUFFICIENT_INVENTORY',
        details: {
          shortages: [
            { tierId: fixture.tiers.vip.id, tierName: 'VIP', requested: 2, available: 1 },
          ],
        },
      });
    });

    it('answers 422 when the idempotency key is reused for a different order', async () => {
      const key = randomUUID();
      await reserve(order({ vip: 1 }), { key });

      const response = await reserve(order({ vip: 2 }), { key });

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('answers 422 for a tier that is not part of the concert', async () => {
      const response = await reserve({
        eventId: fixture.eventId,
        items: [{ tierId: randomUUID(), quantity: 1 }],
      });

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('TIER_NOT_FOUND');
    });

    it.each([
      ['a quantity of zero', { quantity: 0 }, 'body.items.0.quantity'],
      ['a fractional quantity', { quantity: 1.5 }, 'body.items.0.quantity'],
      ['a quantity sent as a string', { quantity: '2' }, 'body.items.0.quantity'],
      ['a quantity above the per-tier limit', { quantity: 9 }, 'body.items.0.quantity'],
      ['an unknown field on an item', { quantity: 1, seat: 'A1' }, 'body.items.0'],
      ['a malformed tier id', { quantity: 1, tierId: 'vip' }, 'body.items.0.tierId'],
    ])('rejects %s with 400', async (_case, itemOverrides, path) => {
      const response = await reserve({
        eventId: fixture.eventId,
        items: [{ tierId: fixture.tiers.vip.id, ...itemOverrides }],
      });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.errors.map((error: { path: string }) => error.path)).toContain(path);
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
    });

    it.each([
      [
        'an empty item list',
        (body: Record<string, unknown>) => ({ ...body, items: [] }),
        'body.items',
      ],
      [
        'the same tier listed twice',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [...(body.items as unknown[]), ...(body.items as unknown[])],
        }),
        'body.items',
      ],
      [
        'a missing item list',
        ({ eventId }: Record<string, unknown>) => ({ eventId }),
        'body.items',
      ],
      [
        'a malformed concert id',
        (body: Record<string, unknown>) => ({ ...body, eventId: '42' }),
        'body.eventId',
      ],
      [
        'an unknown top-level field',
        (body: Record<string, unknown>) => ({ ...body, discountCode: 'FREE' }),
        'body',
      ],
    ])('rejects %s with 400', async (_case, mutate, path) => {
      const response = await reserve(mutate(order({ vip: 1 })));

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('VALIDATION_FAILED');
      expect(response.body.errors.map((error: { path: string }) => error.path)).toContain(path);
    });

    it('rejects a request without an Idempotency-Key with 400', async () => {
      const response = await request(testApp.server)
        .post(BOOKINGS_URL)
        .set('X-User-Id', ALICE)
        .send(order({ vip: 1 }));

      expect(response.status).toBe(400);
      expect(response.body.errors).toEqual([
        { path: 'headers.idempotency-key', message: expect.any(String) },
      ]);
    });

    it.each([
      ['missing', undefined],
      ['not a UUID', 'alice'],
    ])('answers 401 when X-User-Id is %s', async (_case, userId) => {
      const pending = request(testApp.server).post(BOOKINGS_URL).set('Idempotency-Key', 'k-1');
      if (userId) {
        void pending.set('X-User-Id', userId);
      }

      const response = await pending.send(order({ vip: 1 }));

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHENTICATED');
    });

    it('answers 503, without crashing, when its database connection is killed mid-reservation', async () => {
      const other = connectTestDatabase();
      const blocker = await other.pool.connect();
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM ticket_tiers WHERE id = $1 FOR UPDATE', [
        fixture.tiers.vip.id,
      ]);
      const key = randomUUID();
      const stalled = reserve(order({ vip: 1 }), { key }).then((response) => response);
      const backendPid = await vi.waitFor(async () => {
        const { rows } = await other.pool.query<{ pid: number }>(
          `SELECT pid FROM pg_stat_activity
            WHERE application_name = 'ticket-booking-api' AND wait_event_type = 'Lock'`,
        );
        expect(rows).toHaveLength(1);
        return rows[0]!.pid;
      });

      await other.pool.query('SELECT pg_terminate_backend($1)', [backendPid]);
      const response = await stalled;
      await blocker.query('ROLLBACK');
      blocker.release();
      await other.close();

      expect(response.status).toBe(503);
      expect(response.body.code).toBe('SERVICE_BUSY');
      expect(response.headers['retry-after']).toBe('1');
      // The pool recovers, and a retry with the same key books exactly once.
      const retry = await reserve(order({ vip: 1 }), { key });
      expect(retry.status).toBe(201);
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(9);
      await assertStockInvariant(testApp.db);
    });

    it('answers 503 with Retry-After when no database connection frees up in time', async () => {
      const starved = await createTestApp({
        env: { DB_POOL_MAX: 1, DB_CONNECTION_TIMEOUT_MS: 300 },
      });
      const onlyConnection = await starved.app.get<Pool>(PG_POOL).connect();

      const startedAt = Date.now();
      const response = await reserve(order({ vip: 1 }), { app: starved });
      const elapsedMs = Date.now() - startedAt;
      onlyConnection.release();
      const afterwards = await reserve(order({ vip: 1 }), { app: starved });
      await starved.close();

      expect(response.status).toBe(503);
      expect(response.body.code).toBe('SERVICE_BUSY');
      expect(response.headers['retry-after']).toBe('1');
      expect(elapsedMs).toBeLessThan(2_000);
      expect(afterwards.status).toBe(201);
    });

    it('answers 503 with Retry-After, for reads and writes, while the database is unreachable', async () => {
      const cutOff = await createTestApp({
        env: { DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' },
      });

      const booking = await reserve(order({ vip: 1 }), { app: cutOff });
      const availability = await request(cutOff.server).get(
        `/api/v1/events/${fixture.eventId}/availability`,
      );
      await cutOff.close();

      expect(booking.status).toBe(503);
      expect(booking.body.code).toBe('SERVICE_BUSY');
      expect(booking.headers['retry-after']).toBe('1');
      expect(availability.status).toBe(503);
      expect(availability.headers['retry-after']).toBe('1');
    });

    it('sells exactly the 5 tickets in stock to 50 simultaneous HTTP requests', async () => {
      fixture = await testApp.reset({ ga: 5 });

      const responses = await Promise.all(
        Array.from({ length: 50 }, () => reserve(order({ ga: 1 }), { userId: randomUUID() })),
      );

      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(5);
      expect(statuses.filter((status) => status === 409)).toHaveLength(45);
      expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(0);
      await assertStockInvariant(testApp.db);
    });

    it('answers 503 with Retry-After, leaving nothing behind, when a tier stays locked too long', async () => {
      const impatient = await createTestApp({ env: { DB_LOCK_TIMEOUT_MS: 200 } });
      const other = connectTestDatabase();
      const blocker = await other.pool.connect();
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM ticket_tiers WHERE id = $1 FOR UPDATE', [
        fixture.tiers.vip.id,
      ]);

      const response = await reserve(order({ vip: 1 }), { app: impatient });
      await blocker.query('ROLLBACK');
      blocker.release();
      await other.close();
      await impatient.close();

      expect(response.status).toBe(503);
      expect(response.body.code).toBe('SERVICE_BUSY');
      expect(response.headers['retry-after']).toBe('1');
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
      await assertStockInvariant(testApp.db);
    });
  });

  describe('reading bookings', () => {
    it('returns the booking to its owner', async () => {
      const created = await reserve(order({ vip: 1 }));

      const response = await request(testApp.server)
        .get(`${BOOKINGS_URL}/${created.body.id}`)
        .set('X-User-Id', ALICE);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(aMomentLater(created.body));
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it('answers 404 for a booking that belongs to someone else', async () => {
      const created = await reserve(order({ vip: 1 }), { userId: ALICE });

      const response = await request(testApp.server)
        .get(`${BOOKINGS_URL}/${created.body.id}`)
        .set('X-User-Id', BOB);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('BOOKING_NOT_FOUND');
    });

    it("lists only the caller's bookings", async () => {
      const mine = await reserve(order({ vip: 1 }), { userId: ALICE });
      await reserve(order({ ga: 1 }), { userId: BOB });

      const response = await request(testApp.server).get(BOOKINGS_URL).set('X-User-Id', ALICE);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ bookings: [aMomentLater(mine.body)] });
    });
  });

  describe('operational controls', () => {
    it('pauses new bookings when the flag is off, while the catalog stays available', async () => {
      await testApp.app.get<Redis>(REDIS).set('flag:bookings.reserve', 'off');
      const paused = await createTestApp();

      const booking = await reserve(order({ vip: 1 }), { app: paused });
      const catalog = await request(paused.server).get('/api/v1/events');
      await paused.close();

      expect(booking.status).toBe(503);
      expect(booking.body.code).toBe('BOOKINGS_PAUSED');
      expect(booking.headers['retry-after']).toBe('30');
      expect(catalog.status).toBe(200);
      expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
    });

    it('limits how many booking requests one user can make per window', async () => {
      const limited = await createTestApp({ env: { BOOKING_RATE_LIMIT_MAX_REQUESTS: 2 } });
      const attempt = (userId: string) => reserve(order({ ga: 1 }), { app: limited, userId });

      // The same user, however the id is written, shares one budget.
      const statuses = [
        (await attempt(ALICE)).status,
        (await attempt(ALICE.toUpperCase())).status,
        (await attempt(ALICE)).status,
      ];
      const throttled = await attempt(ALICE);
      const otherUser = await attempt(BOB);
      const read = await request(limited.server).get('/api/v1/events');
      await limited.close();

      expect(statuses).toEqual([201, 201, 429]);
      expect(throttled.body.code).toBe('RATE_LIMITED');
      expect(throttled.body.detail).toBe('Too many requests. Please wait a moment and try again.');
      expect(otherUser.status).toBe(201);
      expect(read.status).toBe(200);
    });

    it('limits callers by address when X-User-Id is not a valid id', async () => {
      const limited = await createTestApp({ env: { RATE_LIMIT_MAX_REQUESTS: 2 } });
      const browse = (userId: string) =>
        request(limited.server).get('/api/v1/events').set('X-User-Id', userId);

      const statuses = [
        (await browse('one')).status,
        (await browse('two')).status,
        (await browse('three')).status,
      ];
      await limited.close();

      expect(statuses).toEqual([200, 200, 429]);
    });

    it('holds, pays for and cancels bookings while Redis is unreachable', async () => {
      const degraded = await createTestApp({ env: { REDIS_URL: 'redis://127.0.0.1:1' } });
      const act = (path: string, body?: object) =>
        request(degraded.server).post(`${BOOKINGS_URL}/${path}`).set('X-User-Id', ALICE).send(body);

      const startedAt = Date.now();
      const paidFor = await reserve(order({ vip: 1 }), { app: degraded });
      const payment = await act(`${paidFor.body.id}/pay`, { paymentToken: 'tok_approve' });
      const released = await reserve(order({ ga: 2 }), { app: degraded });
      const cancellation = await act(`${released.body.id}/cancel`);
      const availability = await request(degraded.server).get(
        `/api/v1/events/${fixture.eventId}/availability`,
      );
      const elapsedMs = Date.now() - startedAt;
      await degraded.close();

      expect([paidFor.status, payment.status, released.status, cancellation.status]).toEqual([
        201, 200, 201, 200,
      ]);
      expect(payment.body.status).toBe('CONFIRMED');
      expect(
        availability.body.tiers.map(
          (tier: { availableQuantity: number }) => tier.availableQuantity,
        ),
      ).toEqual([9, 10, 10]);
      expect(elapsedMs).toBeLessThan(2_000);
      await assertStockInvariant(testApp.db);
    });

    it('counts reservations and rejections, by reason, in the metrics', async () => {
      const metered = await createTestApp();
      await reserve(order({ vip: 1 }), { app: metered });
      await reserve(order({ vip: 8 }), { app: metered });
      await reserve(order({ vip: 8 }), { app: metered });

      const { text } = await request(metered.server).get('/metrics');
      await metered.close();

      expect(text).toContain('bookings_reserved_total 2');
      expect(text).toContain('bookings_rejected_total{reason="INSUFFICIENT_INVENTORY"} 1');
    });
  });
});
