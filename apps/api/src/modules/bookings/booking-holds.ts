import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, lte, type SQL, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  READ_COMMITTED,
  type Transaction,
} from '../../infrastructure/database/database.types.js';
import { bookingItems, bookings } from '../../infrastructure/database/schema.js';
import { MetricsService } from '../../infrastructure/metrics/metrics.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { TicketInventory } from '../catalog/ticket-inventory.js';

export type ReleaseOutcome = 'CANCELLED' | 'EXPIRED' | 'PAYMENT_FAILED';

interface ReleasedHold {
  id: string;
  eventId: string;
}

/**
 * Ends holds and returns their tickets to stock. Cancellation, a declined
 * payment and expiry all come through here, so "a hold's tickets go back on
 * sale exactly once" is enforced in one place.
 */
@Injectable()
export class BookingHolds {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly inventory: TicketInventory,
    private readonly catalog: CatalogService,
    private readonly metrics: MetricsService,
  ) {}

  /** Ends one hold. Returns false, changing nothing, if the booking was no longer PENDING. */
  async release(
    bookingId: string,
    outcome: Exclude<ReleaseOutcome, 'EXPIRED'>,
    reason?: string,
  ): Promise<boolean> {
    const released = await this.db.transaction(
      (tx) => this.end(tx, eq(bookings.id, bookingId), outcome, reason),
      READ_COMMITTED,
    );
    await this.afterCommit(released, outcome);
    return released.length === 1;
  }

  /** Ends up to `batchSize` holds whose time has run out, oldest first. Returns how many it ended. */
  async expireOverdue(batchSize: number): Promise<number> {
    const released = await this.db.transaction(async (tx) => {
      // Every API instance runs this sweep. FOR UPDATE SKIP LOCKED lets each sweep
      // lock the overdue holds it takes and pass over rows another sweep, or a
      // payment or cancellation in progress, has locked. No hold is handled twice
      // and sweeps never queue behind each other.
      const overdue = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(and(eq(bookings.status, 'PENDING'), lte(bookings.expiresAt, sql`now()`)))
        .orderBy(asc(bookings.expiresAt))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      if (overdue.length === 0) {
        return [];
      }
      return this.end(
        tx,
        inArray(
          bookings.id,
          overdue.map((hold) => hold.id),
        ),
        'EXPIRED',
      );
    }, READ_COMMITTED);
    await this.afterCommit(released, 'EXPIRED');
    return released.length;
  }

  /**
   * The UPDATE matches only bookings that are still PENDING, and it locks the
   * rows it changes. When a cancellation, a declined payment and the expiry
   * sweep race for the same booking, the first to commit wins; the others match
   * no row, so they return no tickets. Stock moves in the same transaction.
   */
  private async end(
    tx: Transaction,
    which: SQL,
    outcome: ReleaseOutcome,
    reason?: string,
  ): Promise<ReleasedHold[]> {
    const released = await tx
      .update(bookings)
      .set({ status: outcome, failureReason: reason ?? null, updatedAt: sql`now()` })
      .where(and(which, eq(bookings.status, 'PENDING')))
      .returning({ id: bookings.id, eventId: bookings.eventId });
    if (released.length === 0) {
      return [];
    }
    const lines = await tx
      .select({
        tierId: bookingItems.tierId,
        quantity: sql<number>`sum(${bookingItems.quantity})`.mapWith(Number),
      })
      .from(bookingItems)
      .where(
        inArray(
          bookingItems.bookingId,
          released.map((hold) => hold.id),
        ),
      )
      .groupBy(bookingItems.tierId);
    await this.inventory.release(tx, lines);
    return released;
  }

  private async afterCommit(released: ReleasedHold[], outcome: ReleaseOutcome): Promise<void> {
    if (released.length === 0) {
      return;
    }
    this.metrics.holdsReleased.inc({ outcome }, released.length);
    await this.catalog.invalidateAvailability([...new Set(released.map((hold) => hold.eventId))]);
  }
}
