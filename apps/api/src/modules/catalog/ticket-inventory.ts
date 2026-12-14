import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Transaction } from '../../infrastructure/database/database.types.js';
import { ticketTiers } from '../../infrastructure/database/schema.js';
import {
  InsufficientInventoryError,
  type StockShortage,
  TierNotFoundError,
} from './catalog.errors.js';

export interface TicketLine {
  tierId: string;
  quantity: number;
}

export interface ReservedLine extends TicketLine {
  tierName: string;
  unitPriceCents: number;
}

/**
 * The only code that changes ticket stock. Both operations run inside the
 * caller's transaction, so stock moves together with the booking that causes it.
 */
@Injectable()
export class TicketInventory {
  /**
   * Takes the requested tickets out of stock, or throws without changing anything.
   * `lines` must name each tier at most once (the request schema guarantees it).
   */
  async reserve(tx: Transaction, eventId: string, lines: TicketLine[]): Promise<ReservedLine[]> {
    const requested = new Map(lines.map((line) => [line.tierId, line.quantity]));
    const quantityFor = (tierId: string): number => requested.get(tierId) ?? 0;

    // Row-level locks: SELECT ... FOR UPDATE locks every requested tier row until
    // this transaction ends. A second buyer of the same tier waits here, and when
    // we commit they read the stock we left, never a stale count. This is what
    // makes "check, then decrement" safe against a concurrent booking.
    //
    // ORDER BY id makes every transaction take its locks in the same order, so
    // two multi-tier bookings can never each hold a row the other needs (deadlock).
    const tiers = await tx
      .select({
        id: ticketTiers.id,
        name: ticketTiers.name,
        priceCents: ticketTiers.priceCents,
        availableQuantity: ticketTiers.availableQuantity,
      })
      .from(ticketTiers)
      .where(and(eq(ticketTiers.eventId, eventId), inArray(ticketTiers.id, [...requested.keys()])))
      .orderBy(asc(ticketTiers.id))
      .for('update');

    if (tiers.length !== requested.size) {
      const found = new Set(tiers.map((tier) => tier.id));
      throw new TierNotFoundError(
        eventId,
        [...requested.keys()].filter((tierId) => !found.has(tierId)),
      );
    }

    // Checked under the lock, for every tier at once, so the buyer learns everything that is short.
    const shortages: StockShortage[] = tiers
      .filter((tier) => tier.availableQuantity < quantityFor(tier.id))
      .map((tier) => ({
        tierId: tier.id,
        tierName: tier.name,
        requested: quantityFor(tier.id),
        available: tier.availableQuantity,
      }));
    if (shortages.length > 0) {
      throw new InsufficientInventoryError(shortages);
    }

    for (const tier of tiers) {
      await this.decrement(tx, tier.id, quantityFor(tier.id));
    }

    return tiers.map((tier) => ({
      tierId: tier.id,
      tierName: tier.name,
      quantity: quantityFor(tier.id),
      unitPriceCents: tier.priceCents,
    }));
  }

  /** Puts tickets back on sale. The caller must already have ended the hold they belonged to. */
  async release(tx: Transaction, lines: TicketLine[]): Promise<void> {
    // Ascending tier id, the order reserve() locks in, so a release and a reservation cannot deadlock.
    const ordered = [...lines].sort((a, b) => (a.tierId < b.tierId ? -1 : 1));
    for (const { tierId, quantity } of ordered) {
      await tx
        .update(ticketTiers)
        .set({ availableQuantity: sql`${ticketTiers.availableQuantity} + ${quantity}` })
        .where(eq(ticketTiers.id, tierId));
    }
  }

  private async decrement(tx: Transaction, tierId: string, quantity: number): Promise<void> {
    // The WHERE clause repeats the stock check inside the UPDATE itself, and the
    // table's CHECK (available_quantity >= 0) would reject the row regardless.
    // Either guard alone already makes a negative stock impossible.
    const updated = await tx
      .update(ticketTiers)
      .set({ availableQuantity: sql`${ticketTiers.availableQuantity} - ${quantity}` })
      .where(and(eq(ticketTiers.id, tierId), gte(ticketTiers.availableQuantity, quantity)))
      .returning({ id: ticketTiers.id });
    if (updated.length !== 1) {
      throw new Error(`Stock for tier ${tierId} changed while its row was locked`);
    }
  }
}
