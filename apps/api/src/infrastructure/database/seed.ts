import { sql } from 'drizzle-orm';
import type { Database } from './database.types.js';
import { events, ticketTiers } from './schema.js';

const VIP_PRICE_CENTS = 10_000;
const FRONT_ROW_PRICE_CENTS = 5_000;
const GENERAL_ADMISSION_PRICE_CENTS = 1_000;

interface SeedEvent {
  id: string;
  name: string;
  venue: string;
  startsAt: Date;
  capacity: { vip: number; frontRow: number; generalAdmission: number };
}

// Fixed ids keep URLs stable across re-seeds and let the README link to them.
const SEED_EVENTS: SeedEvent[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Aurora Nights: World Tour',
    venue: 'Skyline Arena, New York',
    startsAt: new Date('2027-03-20T00:00:00Z'),
    capacity: { vip: 50, frontRow: 150, generalAdmission: 800 },
  },
  {
    // Deliberately tiny, so selling out and racing for the last ticket are easy to try by hand.
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Midnight Sessions: Intimate Show',
    venue: 'The Vault, London',
    startsAt: new Date('2027-04-10T19:00:00Z'),
    capacity: { vip: 5, frontRow: 10, generalAdmission: 25 },
  },
];

function tiersOf(event: SeedEvent): (typeof ticketTiers.$inferInsert)[] {
  const idPrefix = event.id.slice(0, 23);
  const tier = (suffix: string, name: string, priceCents: number, quantity: number) => ({
    id: `${idPrefix}-${suffix}`,
    eventId: event.id,
    name,
    priceCents,
    totalQuantity: quantity,
    availableQuantity: quantity,
  });
  return [
    tier('000000000001', 'VIP', VIP_PRICE_CENTS, event.capacity.vip),
    tier('000000000002', 'Front Row', FRONT_ROW_PRICE_CENTS, event.capacity.frontRow),
    tier(
      '000000000003',
      'General Admission',
      GENERAL_ADMISSION_PRICE_CENTS,
      event.capacity.generalAdmission,
    ),
  ];
}

/** Idempotent: rows that already exist, including their current stock, are left untouched. */
export async function seedDatabase(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(events)
      .values(SEED_EVENTS.map(({ id, name, venue, startsAt }) => ({ id, name, venue, startsAt })))
      .onConflictDoNothing();
    await tx.insert(ticketTiers).values(SEED_EVENTS.flatMap(tiersOf)).onConflictDoNothing();
  });
}

/** Demo helper: deletes every booking and puts every ticket back on sale. */
export async function resetBookings(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`TRUNCATE TABLE idempotency_keys, booking_items, bookings`);
    await tx.update(ticketTiers).set({ availableQuantity: ticketTiers.totalQuantity });
  });
}
