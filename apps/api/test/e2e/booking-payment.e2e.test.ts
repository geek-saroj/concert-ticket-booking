import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALICE, BOB, lapseHold } from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

const BOOKINGS_URL = '/api/v1/bookings';

describe('payment and cancellation API', () => {
  let testApp: TestApp;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp({ env: { PAYMENT_TIMEOUT_MS: 100 } });
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset();
  });

  const hold = async (userId = ALICE): Promise<string> => {
    const response = await request(testApp.server)
      .post(BOOKINGS_URL)
      .set('X-User-Id', userId)
      .set('Idempotency-Key', randomUUID())
      .send({ eventId: fixture.eventId, items: [{ tierId: fixture.tiers.vip.id, quantity: 2 }] });
    return response.body.id as string;
  };
  const pay = (
    bookingId: string,
    body: unknown = { paymentToken: 'tok_approve' },
    userId = ALICE,
  ) =>
    request(testApp.server)
      .post(`${BOOKINGS_URL}/${bookingId}/pay`)
      .set('X-User-Id', userId)
      .send(body as object);
  const cancel = (bookingId: string, userId = ALICE) =>
    request(testApp.server).post(`${BOOKINGS_URL}/${bookingId}/cancel`).set('X-User-Id', userId);
  const read = (bookingId: string) =>
    request(testApp.server).get(`${BOOKINGS_URL}/${bookingId}`).set('X-User-Id', ALICE);
  const vipStock = () => availableStock(testApp.db, fixture.tiers.vip.id);

  describe('POST /api/v1/bookings/:id/pay', () => {
    it('answers 200 with the confirmed booking when the payment is approved', async () => {
      const bookingId = await hold();

      const response = await pay(bookingId);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: bookingId,
        status: 'CONFIRMED',
        paymentReference: `sim_${bookingId}`,
      });
      expect(Date.parse(response.body.confirmedAt)).not.toBeNaN();
    });

    it('answers 402 and releases the tickets when the payment is declined', async () => {
      const bookingId = await hold();

      const response = await pay(bookingId, { paymentToken: 'tok_decline' });

      expect(response.status).toBe(402);
      expect(response.body).toMatchObject({
        code: 'PAYMENT_DECLINED',
        details: { reason: 'card_declined' },
      });
      expect((await read(bookingId)).body.status).toBe('PAYMENT_FAILED');
      expect(await vipStock()).toBe(10);
    });

    it('answers 503 with Retry-After and keeps the hold when the provider times out', async () => {
      const bookingId = await hold();

      const response = await pay(bookingId, { paymentToken: 'tok_timeout' });

      expect(response.status).toBe(503);
      expect(response.body.code).toBe('PAYMENT_UNAVAILABLE');
      expect(response.headers['retry-after']).toBe('5');
      expect((await read(bookingId)).body.status).toBe('PENDING');
    });

    it('answers 409 HOLD_EXPIRED once the hold has lapsed', async () => {
      const bookingId = await hold();
      await lapseHold(testApp.db, bookingId);

      const response = await pay(bookingId);

      expect(response.status).toBe(409);
      expect(response.body.code).toBe('HOLD_EXPIRED');
      expect((await read(bookingId)).body.status).toBe('EXPIRED');
    });

    it.each([
      ['an unknown payment token', { paymentToken: 'tok_free' }, 'body.paymentToken'],
      ['a missing payment token', {}, 'body.paymentToken'],
      ['an unknown field', { paymentToken: 'tok_approve', amountCents: 1 }, 'body'],
    ])('rejects %s with 400', async (_case, body, path) => {
      const bookingId = await hold();

      const response = await pay(bookingId, body);

      expect(response.status).toBe(400);
      expect(response.body.errors.map((error: { path: string }) => error.path)).toContain(path);
      expect((await read(bookingId)).body.status).toBe('PENDING');
    });

    it("answers 404 for someone else's booking", async () => {
      const bookingId = await hold(ALICE);

      const response = await pay(bookingId, { paymentToken: 'tok_approve' }, BOB);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('BOOKING_NOT_FOUND');
    });
  });

  describe('POST /api/v1/bookings/:id/cancel', () => {
    it('answers 200 with the cancelled booking and releases the tickets', async () => {
      const bookingId = await hold();

      const response = await cancel(bookingId);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ id: bookingId, status: 'CANCELLED' });
      expect(await vipStock()).toBe(10);
    });

    it('answers 409 for a booking that has been paid for', async () => {
      const bookingId = await hold();
      await pay(bookingId);

      const response = await cancel(bookingId);

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        code: 'BOOKING_NOT_CANCELLABLE',
        details: { status: 'CONFIRMED' },
      });
    });

    it("answers 404 for someone else's booking", async () => {
      const bookingId = await hold(ALICE);

      const response = await cancel(bookingId, BOB);

      expect(response.status).toBe(404);
    });
  });

  it('counts confirmations, declines and released holds in the metrics', async () => {
    const metered = await createTestApp();
    const confirmed = await hold();
    const declined = await hold();
    const cancelled = await hold();
    const withApp = (path: string, body?: object) =>
      request(metered.server).post(`${BOOKINGS_URL}/${path}`).set('X-User-Id', ALICE).send(body);

    await withApp(`${confirmed}/pay`, { paymentToken: 'tok_approve' });
    await withApp(`${declined}/pay`, { paymentToken: 'tok_decline' });
    await withApp(`${cancelled}/cancel`);
    const { text } = await request(metered.server).get('/metrics');
    await metered.close();

    expect(text).toContain('bookings_confirmed_total 1');
    expect(text).toContain('payments_declined_total 1');
    expect(text).toContain('booking_holds_released_total{outcome="PAYMENT_FAILED"} 1');
    expect(text).toContain('booking_holds_released_total{outcome="CANCELLED"} 1');
    await assertStockInvariant(testApp.db);
  });
});
