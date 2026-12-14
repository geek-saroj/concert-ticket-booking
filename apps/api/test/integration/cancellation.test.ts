import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { BookingPaymentService } from '../../src/modules/bookings/booking-payment.service.js';
import type { BookingView } from '../../src/modules/bookings/booking.types.js';
import { CatalogService } from '../../src/modules/catalog/catalog.service.js';
import { ALICE, BOB, errorCode, race, reserveCommand } from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('cancelling a booking', () => {
  let testApp: TestApp;
  let bookings: BookingService;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp();
    bookings = testApp.app.get(BookingService);
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset();
  });

  afterEach(async () => {
    await assertStockInvariant(testApp.db);
  });

  const hold = async (): Promise<BookingView> => {
    const { booking } = await bookings.reserve(
      reserveCommand(fixture, { vip: 2, ga: 1 }, { userId: ALICE }),
    );
    return booking;
  };
  const vipStock = () => availableStock(testApp.db, fixture.tiers.vip.id);

  it('marks the booking CANCELLED and puts its tickets back on sale', async () => {
    const booking = await hold();

    const cancelled = await bookings.cancel(ALICE, booking.id);

    expect(cancelled.status).toBe('CANCELLED');
    expect(await vipStock()).toBe(10);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(10);
  });

  it('is a no-op the second time: same booking, tickets released once', async () => {
    const booking = await hold();
    const first = await bookings.cancel(ALICE, booking.id);

    const second = await bookings.cancel(ALICE, booking.id);

    expect(second).toEqual(first);
    expect(await vipStock()).toBe(10);
  });

  it('releases the tickets exactly once when 10 cancellations arrive at once', async () => {
    const booking = await hold();

    const { won, lost } = await race(
      Array.from({ length: 10 }, () => bookings.cancel(ALICE, booking.id)),
    );

    expect(lost).toEqual([]);
    expect(won.every((cancelled) => cancelled.status === 'CANCELLED')).toBe(true);
    expect(await vipStock()).toBe(10);
  });

  it('refuses to cancel a booking that has been paid for', async () => {
    const booking = await hold();
    await testApp.app
      .get(BookingPaymentService)
      .pay({ userId: ALICE, bookingId: booking.id, paymentToken: 'tok_approve' });

    const error = await bookings.cancel(ALICE, booking.id).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_CANCELLABLE');
    expect((error as { details: unknown }).details).toEqual({ status: 'CONFIRMED' });
    expect(await vipStock()).toBe(8);
  });

  it("does not let a user cancel someone else's booking", async () => {
    const booking = await hold();

    const error = await bookings.cancel(BOB, booking.id).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_FOUND');
    expect(await vipStock()).toBe(8);
  });

  it('refreshes cached availability as soon as the tickets are released', async () => {
    const catalog = testApp.app.get(CatalogService);
    const booking = await hold();
    const cachedVip = async () =>
      (await catalog.getAvailability(fixture.eventId)).tiers[0]?.availableQuantity;
    expect(await cachedVip()).toBe(8);

    await bookings.cancel(ALICE, booking.id);

    expect(await cachedVip()).toBe(10);
  });
});
