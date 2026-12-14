import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bookings as bookingsTable } from '../../src/infrastructure/database/schema.js';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { CatalogService } from '../../src/modules/catalog/catalog.service.js';
import {
  ALICE,
  aMomentLater,
  BOB,
  errorCode,
  lapseHold,
  reserveCommand,
} from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('reserving tickets', () => {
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

  it('takes the tickets out of stock and creates a PENDING booking', async () => {
    const { booking, replayed } = await bookings.reserve(
      reserveCommand(fixture, { vip: 2, ga: 3 }),
    );

    expect(replayed).toBe(false);
    expect(booking.status).toBe('PENDING');
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
    expect(await availableStock(testApp.db, fixture.tiers.frontRow.id)).toBe(10);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(7);
  });

  it('records the price of each tier at booking time and totals the order in USD', async () => {
    const { booking } = await bookings.reserve(reserveCommand(fixture, { ga: 3, vip: 2 }));

    expect(booking.items).toEqual([
      { tierId: fixture.tiers.vip.id, tierName: 'VIP', quantity: 2, unitPriceCents: 10_000 },
      {
        tierId: fixture.tiers.ga.id,
        tierName: 'General Admission',
        quantity: 3,
        unitPriceCents: 1_000,
      },
    ]);
    expect(booking.totalCents).toBe(23_000);
    expect(booking.currency).toBe('USD');
  });

  it('holds the tickets for 300 seconds', async () => {
    const { booking } = await bookings.reserve(reserveCommand(fixture, { vip: 1 }));

    expect(booking.expiresAt.getTime() - booking.createdAt.getTime()).toBe(300_000);
  });

  it('reports how long the hold has left, measured on the database clock', async () => {
    const { booking: held } = await bookings.reserve(
      reserveCommand(fixture, { vip: 1 }, { userId: ALICE }),
    );

    const readBack = await bookings.getBooking(ALICE, held.id);

    expect(held.holdRemainingMs).toBeGreaterThan(295_000);
    expect(held.holdRemainingMs).toBeLessThanOrEqual(300_000);
    expect(readBack.holdRemainingMs).toBeGreaterThan(295_000);
    expect(readBack.holdRemainingMs).toBeLessThanOrEqual(held.holdRemainingMs);
  });

  it('reports no time left once the hold has lapsed or the booking has been cancelled', async () => {
    const reserveForAlice = async () =>
      (await bookings.reserve(reserveCommand(fixture, { vip: 1 }, { userId: ALICE }))).booking;
    const lapsed = await reserveForAlice();
    const cancelled = await reserveForAlice();
    await lapseHold(testApp.db, lapsed.id);

    const lapsedView = await bookings.getBooking(ALICE, lapsed.id);
    const cancelledView = await bookings.cancel(ALICE, cancelled.id);

    expect(lapsedView).toMatchObject({ status: 'EXPIRED', holdRemainingMs: 0 });
    expect(cancelledView).toMatchObject({ status: 'CANCELLED', holdRemainingMs: 0 });
  });

  it('rejects a tier that does not belong to the concert, changing nothing', async () => {
    const command = reserveCommand(fixture, { vip: 1 });
    command.items.push({ tierId: randomUUID(), quantity: 1 });

    const error = await bookings.reserve(command).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('TIER_NOT_FOUND');
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
    expect(await testApp.db.$count(bookingsTable)).toBe(0);
  });

  it('reports every tier that is short, with the requested and available quantities', async () => {
    fixture = await testApp.reset({ vip: 1, ga: 0 });

    const error = await bookings
      .reserve(reserveCommand(fixture, { vip: 2, frontRow: 1, ga: 1 }))
      .catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('INSUFFICIENT_INVENTORY');
    expect((error as { details: unknown }).details).toEqual({
      shortages: [
        { tierId: fixture.tiers.vip.id, tierName: 'VIP', requested: 2, available: 1 },
        {
          tierId: fixture.tiers.ga.id,
          tierName: 'General Admission',
          requested: 1,
          available: 0,
        },
      ],
    });
  });

  it('rejects more than 8 tickets of one tier in a booking', async () => {
    const error = await bookings
      .reserve(reserveCommand(fixture, { vip: 1, ga: 9 }))
      .catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('VALIDATION_FAILED');
    expect((error as { errors: unknown }).errors).toEqual([
      { path: 'body.items.1.quantity', message: 'At most 8 tickets per tier in one booking.' },
    ]);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(10);
  });

  it('lets the buyer read the booking back', async () => {
    const { booking } = await bookings.reserve(
      reserveCommand(fixture, { vip: 1 }, { userId: ALICE }),
    );

    await expect(bookings.getBooking(ALICE, booking.id)).resolves.toEqual(aMomentLater(booking));
  });

  it('hides a booking from every other user', async () => {
    const { booking } = await bookings.reserve(
      reserveCommand(fixture, { vip: 1 }, { userId: ALICE }),
    );

    const error = await bookings.getBooking(BOB, booking.id).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_FOUND');
  });

  it("lists only the caller's bookings, newest first", async () => {
    const first = await bookings.reserve(reserveCommand(fixture, { vip: 1 }, { userId: ALICE }));
    const second = await bookings.reserve(reserveCommand(fixture, { ga: 2 }, { userId: ALICE }));
    await bookings.reserve(reserveCommand(fixture, { ga: 1 }, { userId: BOB }));

    const listed = await bookings.listBookings(ALICE);

    expect(listed.map((booking) => booking.id)).toEqual([second.booking.id, first.booking.id]);
    expect(listed[0]).toEqual(aMomentLater(second.booking));
  });

  it('refreshes cached availability as soon as the reservation commits', async () => {
    const catalog = testApp.app.get(CatalogService);
    const vipAvailable = async () =>
      (await catalog.getAvailability(fixture.eventId)).tiers[0]?.availableQuantity;
    expect(await vipAvailable()).toBe(10);

    await bookings.reserve(reserveCommand(fixture, { vip: 2 }));

    expect(await vipAvailable()).toBe(8);
  });
});
