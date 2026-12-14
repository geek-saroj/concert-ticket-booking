import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pgErrorCode } from '../../src/infrastructure/database/pg-error.js';
import {
  bookingItems,
  bookings,
  events,
  ticketTiers,
} from '../../src/infrastructure/database/schema.js';
import { resetBookings, seedDatabase } from '../../src/infrastructure/database/seed.js';
import { type Fixture, resetDatabase, truncateAll } from '../support/fixtures.js';
import { availableStock } from '../support/invariants.js';
import { connectTestDatabase, type TestDatabase } from '../support/test-database.js';

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const USER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BOOKING_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function sqlStateOf(operation: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await operation;
    return undefined;
  } catch (error) {
    return pgErrorCode(error);
  }
}

describe('database schema', () => {
  let database: TestDatabase;
  let fixture: Fixture;

  beforeAll(() => {
    database = connectTestDatabase();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    fixture = await resetDatabase(database.db);
  });

  function pendingBooking(overrides: Partial<typeof bookings.$inferInsert> = {}) {
    return {
      id: BOOKING_ID,
      userId: USER_ID,
      eventId: fixture.eventId,
      status: 'PENDING' as const,
      totalCents: 10_000,
      expiresAt: new Date(Date.now() + 300_000),
      ...overrides,
    };
  }

  it('creates every table when the migrations run on an empty database', async () => {
    const { rows } = await database.db.execute<{ tablename: string }>(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );

    expect(rows.map((row) => row.tablename)).toEqual([
      'booking_items',
      'bookings',
      'events',
      'idempotency_keys',
      'ticket_tiers',
    ]);
  });

  it('rejects negative available stock', async () => {
    const update = database.db
      .update(ticketTiers)
      .set({ availableQuantity: -1 })
      .where(eq(ticketTiers.id, fixture.tiers.vip.id));

    expect(await sqlStateOf(update)).toBe(CHECK_VIOLATION);
  });

  it('rejects available stock above the tier capacity', async () => {
    const update = database.db
      .update(ticketTiers)
      .set({ availableQuantity: 11 })
      .where(eq(ticketTiers.id, fixture.tiers.vip.id));

    expect(await sqlStateOf(update)).toBe(CHECK_VIOLATION);
  });

  it('rejects two tiers with the same name in one concert', async () => {
    const insert = database.db.insert(ticketTiers).values({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009',
      eventId: fixture.eventId,
      name: fixture.tiers.vip.name,
      priceCents: 10_000,
      totalQuantity: 1,
      availableQuantity: 1,
    });

    expect(await sqlStateOf(insert)).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a booking line with a quantity of zero', async () => {
    await database.db.insert(bookings).values(pendingBooking());

    const insert = database.db.insert(bookingItems).values({
      bookingId: BOOKING_ID,
      tierId: fixture.tiers.vip.id,
      quantity: 0,
      unitPriceCents: 10_000,
    });

    expect(await sqlStateOf(insert)).toBe(CHECK_VIOLATION);
  });

  it('rejects a booking with a total of zero', async () => {
    const insert = database.db.insert(bookings).values(pendingBooking({ totalCents: 0 }));

    expect(await sqlStateOf(insert)).toBe(CHECK_VIOLATION);
  });

  it('rejects a confirmed booking that has no payment reference', async () => {
    const insert = database.db
      .insert(bookings)
      .values(pendingBooking({ status: 'CONFIRMED', confirmedAt: new Date() }));

    expect(await sqlStateOf(insert)).toBe(CHECK_VIOLATION);
  });

  describe('seed', () => {
    beforeEach(async () => {
      await truncateAll(database.db);
    });

    it('creates two concerts, each with the three tiers at the required prices', async () => {
      await seedDatabase(database.db);

      const concerts = await database.db.select().from(events);
      const tiers = await database.db
        .select({ name: ticketTiers.name, priceCents: ticketTiers.priceCents })
        .from(ticketTiers)
        .orderBy(ticketTiers.eventId, sql`${ticketTiers.priceCents} DESC`);

      const requiredTiers = [
        { name: 'VIP', priceCents: 10_000 },
        { name: 'Front Row', priceCents: 5_000 },
        { name: 'General Admission', priceCents: 1_000 },
      ];
      expect(concerts).toHaveLength(2);
      expect(tiers).toEqual([...requiredTiers, ...requiredTiers]);
    });

    it('leaves existing rows and stock untouched when it runs again', async () => {
      await seedDatabase(database.db);
      const [tier] = await database.db.select().from(ticketTiers).limit(1);
      await database.db
        .update(ticketTiers)
        .set({ availableQuantity: 1 })
        .where(eq(ticketTiers.id, tier!.id));

      await seedDatabase(database.db);

      expect(await database.db.$count(events)).toBe(2);
      expect(await database.db.$count(ticketTiers)).toBe(6);
      expect(await availableStock(database.db, tier!.id)).toBe(1);
    });

    it('deletes every booking and puts every ticket back on sale on reset', async () => {
      await seedDatabase(database.db);
      const [tier] = await database.db.select().from(ticketTiers).limit(1);
      await database.db
        .update(ticketTiers)
        .set({ availableQuantity: 0 })
        .where(eq(ticketTiers.id, tier!.id));
      await database.db.insert(bookings).values(pendingBooking({ eventId: tier!.eventId }));

      await resetBookings(database.db);

      expect(await database.db.$count(bookings)).toBe(0);
      expect(await availableStock(database.db, tier!.id)).toBe(tier!.totalQuantity);
    });
  });
});
