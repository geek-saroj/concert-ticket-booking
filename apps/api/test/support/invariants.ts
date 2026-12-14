import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import type { Database } from '../../src/infrastructure/database/database.types.js';

interface TierLedger extends Record<string, unknown> {
  name: string;
  total: number;
  available: number;
  committed: number;
}

/**
 * The inventory conservation law: for every tier, tickets still on sale plus
 * tickets held (PENDING) or sold (CONFIRMED) equal the tier's capacity.
 */
export async function assertStockInvariant(db: Database): Promise<void> {
  const { rows } = await db.execute<TierLedger>(sql`
    SELECT t.name,
           t.total_quantity AS total,
           t.available_quantity AS available,
           COALESCE(SUM(i.quantity) FILTER (WHERE b.status IN ('PENDING', 'CONFIRMED')), 0)::int AS committed
      FROM ticket_tiers t
      LEFT JOIN booking_items i ON i.tier_id = t.id
      LEFT JOIN bookings b ON b.id = i.booking_id
     GROUP BY t.id
  `);

  for (const tier of rows) {
    expect(
      tier.available + tier.committed,
      `${tier.name}: available ${tier.available} + committed ${tier.committed} must equal total ${tier.total}`,
    ).toBe(tier.total);
  }
}

export async function availableStock(db: Database, tierId: string): Promise<number> {
  const { rows } = await db.execute<{ available: number }>(
    sql`SELECT available_quantity AS available FROM ticket_tiers WHERE id = ${tierId}`,
  );
  const row = rows[0];
  if (!row) {
    throw new Error(`Tier ${tierId} does not exist`);
  }
  return row.available;
}
