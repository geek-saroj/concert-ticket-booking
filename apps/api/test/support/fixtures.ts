import { sql } from 'drizzle-orm';
import type { Database } from '../../src/infrastructure/database/database.types.js';
import { events, ticketTiers } from '../../src/infrastructure/database/schema.js';

export type TierName = 'vip' | 'frontRow' | 'ga';

export interface FixtureTier {
  id: string;
  name: string;
  priceCents: number;
}

export interface Fixture {
  eventId: string;
  tiers: Record<TierName, FixtureTier>;
}

const DEFAULT_STOCK = 10;

const FIXTURE: Fixture = {
  eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  tiers: {
    vip: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', name: 'VIP', priceCents: 10_000 },
    frontRow: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', name: 'Front Row', priceCents: 5_000 },
    ga: {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
      name: 'General Admission',
      priceCents: 1_000,
    },
  },
};

export async function truncateAll(db: Database): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE idempotency_keys, booking_items, bookings, ticket_tiers, events`,
  );
}

/** Empties every table and inserts one concert whose tiers start with the given stock. */
export async function resetDatabase(
  db: Database,
  stock: Partial<Record<TierName, number>> = {},
): Promise<Fixture> {
  await truncateAll(db);
  await db.insert(events).values({
    id: FIXTURE.eventId,
    name: 'Test Concert',
    venue: 'Test Hall',
    startsAt: new Date('2030-01-01T20:00:00Z'),
  });
  await db.insert(ticketTiers).values(
    (Object.keys(FIXTURE.tiers) as TierName[]).map((name) => {
      const quantity = stock[name] ?? DEFAULT_STOCK;
      return {
        ...FIXTURE.tiers[name],
        eventId: FIXTURE.eventId,
        totalQuantity: quantity,
        availableQuantity: quantity,
      };
    }),
  );
  return FIXTURE;
}
