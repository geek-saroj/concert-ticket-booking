import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bookingItems,
  bookings as bookingsTable,
  idempotencyKeys,
} from '../../src/infrastructure/database/schema.js';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { errorCode, reserveCommand } from '../support/bookings.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

describe('reservation atomicity', () => {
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
    fixture = await testApp.reset({ vip: 10, ga: 3 });
  });

  afterEach(async () => {
    await testApp.db.execute(sql`DROP TRIGGER IF EXISTS reject_booking ON bookings`);
    await assertStockInvariant(testApp.db);
  });

  async function expectNothingWritten(): Promise<void> {
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(10);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(3);
    expect(await testApp.db.$count(bookingsTable)).toBe(0);
    expect(await testApp.db.$count(bookingItems)).toBe(0);
    expect(await testApp.db.$count(idempotencyKeys)).toBe(0);
  }

  it('changes nothing when one tier of a multi-tier order is short', async () => {
    const error = await bookings
      .reserve(reserveCommand(fixture, { vip: 2, ga: 5 }))
      .catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('INSUFFICIENT_INVENTORY');
    await expectNothingWritten();
  });

  it('rolls the stock back when the booking cannot be written, and the same key then succeeds', async () => {
    // A real database failure, raised after the stock has already been decremented.
    await testApp.db.execute(sql`
      CREATE OR REPLACE FUNCTION reject_booking() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated storage failure';
      END $$ LANGUAGE plpgsql
    `);
    await testApp.db.execute(sql`
      CREATE TRIGGER reject_booking BEFORE INSERT ON bookings
      FOR EACH ROW EXECUTE FUNCTION reject_booking()
    `);
    const command = reserveCommand(fixture, { vip: 2, ga: 1 });

    const error = await bookings.reserve(command).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('INTERNAL_ERROR');
    await expectNothingWritten();

    await testApp.db.execute(sql`DROP TRIGGER reject_booking ON bookings`);
    const { booking, replayed } = await bookings.reserve(command);

    expect(replayed).toBe(false);
    expect(booking.status).toBe('PENDING');
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(8);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(2);
    expect(await testApp.db.$count(bookingsTable)).toBe(1);
  });
});
