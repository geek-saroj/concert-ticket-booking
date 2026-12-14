import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { toProblem } from '../../src/common/http/problem-details.js';
import type { Database } from '../../src/infrastructure/database/database.types.js';
import { bookings } from '../../src/infrastructure/database/schema.js';
import type { ReserveCommand } from '../../src/modules/bookings/booking.service.js';
import type { Fixture, TierName } from './fixtures.js';

export const ALICE = 'a11ce000-0000-4000-8000-000000000001';
export const BOB = 'b0b00000-0000-4000-8000-000000000002';

/** A reservation command for the fixture concert. Each call gets a fresh user and idempotency key. */
export function reserveCommand(
  fixture: Fixture,
  quantities: Partial<Record<TierName, number>>,
  overrides: Partial<ReserveCommand> = {},
): ReserveCommand {
  return {
    userId: randomUUID(),
    idempotencyKey: randomUUID(),
    eventId: fixture.eventId,
    items: (Object.entries(quantities) as [TierName, number][]).map(([tier, quantity]) => ({
      tierId: fixture.tiers[tier].id,
      quantity,
    })),
    ...overrides,
  };
}

/** Starts every attempt at once and separates the ones that succeeded from the ones that failed. */
export async function race<T>(attempts: Promise<T>[]): Promise<{ won: T[]; lost: unknown[] }> {
  const results = await Promise.allSettled(attempts);
  const won: T[] = [];
  const lost: unknown[] = [];
  for (const result of results) {
    if (result.status === 'fulfilled') {
      won.push(result.value);
    } else {
      lost.push(result.reason);
    }
  }
  return { won, lost };
}

/** The API error code a thrown error is reported as. */
export function errorCode(error: unknown): string {
  return toProblem(error).body.code;
}

export function errorCodes(errors: unknown[]): string[] {
  return [...new Set(errors.map(errorCode))].sort();
}

/** What a booking should equal when read again: the same, except that its hold has less time left. */
export function aMomentLater<T extends { holdRemainingMs: number }>(booking: T): T {
  return { ...booking, holdRemainingMs: expect.any(Number) as number };
}

/** Moves a hold's deadline into the past, as if its time had run out. */
export async function lapseHold(db: Database, bookingId: string): Promise<void> {
  await db
    .update(bookings)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(eq(bookings.id, bookingId));
}

/** The status stored in the database, before the API's "lapsed hold reads as EXPIRED" rule. */
export async function storedStatus(db: Database, bookingId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ status: bookings.status })
    .from(bookings)
    .where(eq(bookings.id, bookingId));
  return row?.status;
}
