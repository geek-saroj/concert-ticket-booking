import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bookings as bookingsTable } from '../../src/infrastructure/database/schema.js';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { errorCodes, race, reserveCommand } from '../support/bookings.js';
import type { TierName } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

/**
 * The assignment's critical requirement: two users must not be able to book the
 * same ticket. Every test fires many reservations at once through the real
 * service and a real PostgreSQL, then checks what was sold against the stock.
 */
describe('reserving under concurrency', () => {
  let testApp: TestApp;
  let bookings: BookingService;

  beforeAll(async () => {
    testApp = await createTestApp();
    bookings = testApp.app.get(BookingService);
  });

  afterAll(async () => {
    await testApp.close();
  });

  afterEach(async () => {
    await assertStockInvariant(testApp.db);
  });

  it('sells exactly the 10 tickets in stock when 100 buyers ask for one each', async () => {
    const fixture = await testApp.reset({ ga: 10 });

    const { won, lost } = await race(
      Array.from({ length: 100 }, () => bookings.reserve(reserveCommand(fixture, { ga: 1 }))),
    );

    expect(won).toHaveLength(10);
    expect(lost).toHaveLength(90);
    expect(errorCodes(lost)).toEqual(['INSUFFICIENT_INVENTORY']);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(0);
    expect(await testApp.db.$count(bookingsTable)).toBe(10);
  });

  it('sells exactly 3 orders of 3 when 30 buyers race for 10 tickets, leaving 1', async () => {
    const fixture = await testApp.reset({ vip: 10 });

    const { won, lost } = await race(
      Array.from({ length: 30 }, () => bookings.reserve(reserveCommand(fixture, { vip: 3 }))),
    );

    expect(won).toHaveLength(3);
    expect(errorCodes(lost)).toEqual(['INSUFFICIENT_INVENTORY']);
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(1);
  });

  it('gives the last ticket to exactly one of two buyers', async () => {
    const fixture = await testApp.reset({ vip: 1 });

    const { won, lost } = await race([
      bookings.reserve(reserveCommand(fixture, { vip: 1 })),
      bookings.reserve(reserveCommand(fixture, { vip: 1 })),
    ]);

    expect(won).toHaveLength(1);
    expect(errorCodes(lost)).toEqual(['INSUFFICIENT_INVENTORY']);
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(0);
  });

  it('never deadlocks when multi-tier orders list the tiers in opposite orders', async () => {
    const fixture = await testApp.reset({ vip: 40, ga: 40 });
    const vipThenGa = () => reserveCommand(fixture, { vip: 1, ga: 1 });
    const gaThenVip = () => reserveCommand(fixture, { ga: 1, vip: 1 });

    const { won, lost } = await race(
      Array.from({ length: 40 }, (_unused, index) =>
        bookings.reserve(index % 2 === 0 ? vipThenGa() : gaThenVip()),
      ),
    );

    expect(lost).toEqual([]);
    expect(won).toHaveLength(40);
    expect(await availableStock(testApp.db, fixture.tiers.vip.id)).toBe(0);
    expect(await availableStock(testApp.db, fixture.tiers.ga.id)).toBe(0);
  });

  it('behaves the same when the database defaults to a stricter isolation level', async () => {
    const { rows } = await testApp.db.execute<{ name: string }>(
      sql`SELECT current_database() AS name`,
    );
    const database = sql.identifier(rows[0]!.name);
    await testApp.db.execute(
      sql`ALTER DATABASE ${database} SET default_transaction_isolation TO 'repeatable read'`,
    );
    // A new application, so its connections start with the stricter default.
    const strict = await createTestApp();
    try {
      const fixture = await strict.reset({ vip: 1 });
      const strictBookings = strict.app.get(BookingService);

      const { won, lost } = await race(
        Array.from({ length: 30 }, () =>
          strictBookings.reserve(reserveCommand(fixture, { vip: 1 })),
        ),
      );

      expect(won).toHaveLength(1);
      expect(errorCodes(lost)).toEqual(['INSUFFICIENT_INVENTORY']);
    } finally {
      await strict.close();
      await testApp.db.execute(sql`ALTER DATABASE ${database} RESET default_transaction_isolation`);
    }
  });

  it('never oversells any tier under a mixed load of single- and multi-tier orders', async () => {
    const stock = { vip: 7, frontRow: 11, ga: 23 };
    const fixture = await testApp.reset(stock);
    const tierNames: TierName[] = ['vip', 'frontRow', 'ga'];
    // Deterministic pseudo-random orders, so a failure can be reproduced.
    let seed = 42;
    const next = (bound: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % bound;
    };
    const orders = Array.from({ length: 80 }, () => {
      const quantities: Partial<Record<TierName, number>> = {};
      for (const tier of tierNames) {
        if (next(2) === 0) {
          quantities[tier] = 1 + next(4);
        }
      }
      if (Object.keys(quantities).length === 0) {
        quantities.ga = 1;
      }
      return quantities;
    });

    const { won, lost } = await race(
      orders.map((quantities) => bookings.reserve(reserveCommand(fixture, quantities))),
    );

    expect(won.length + lost.length).toBe(80);
    expect(errorCodes(lost)).toEqual(['INSUFFICIENT_INVENTORY']);
    for (const tier of tierNames) {
      const sold = won
        .flatMap(({ booking }) => booking.items)
        .filter((item) => item.tierId === fixture.tiers[tier].id)
        .reduce((total, item) => total + item.quantity, 0);
      expect(sold).toBeLessThanOrEqual(stock[tier]);
      expect(await availableStock(testApp.db, fixture.tiers[tier].id)).toBe(stock[tier] - sold);
    }
  });
});
