import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, gt, inArray, sql } from 'drizzle-orm';
import {
  DATABASE,
  type Database,
  type DbExecutor,
  type Transaction,
} from '../../infrastructure/database/database.types.js';
import { bookingItems, bookings, ticketTiers } from '../../infrastructure/database/schema.js';
import type { ReservedLine } from '../catalog/ticket-inventory.js';
import { type BookingView, CURRENCY } from './booking.types.js';

const MAX_LISTED_BOOKINGS = 50;

/** A booking row plus the two facts about its hold that only the database clock can state. */
type BookingRecord = typeof bookings.$inferSelect & {
  holdLapsed: boolean;
  holdRemainingMs: number;
};

export interface NewBooking {
  id: string;
  userId: string;
  eventId: string;
  totalCents: number;
  holdTtlSeconds: number;
}

const bookingColumns = {
  ...getTableColumns(bookings),
  // Judged by the database clock, the same clock that set expires_at.
  holdLapsed: sql<boolean>`${bookings.status} = 'PENDING' AND ${bookings.expiresAt} <= now()`,
  // Reported so a client can count down without trusting its own clock. This uses
  // clock_timestamp(), not now(): inside the reservation transaction now() is the
  // moment the transaction began, which is seconds ago if it waited for a lock.
  holdRemainingMs: sql<number>`CASE WHEN ${bookings.status} = 'PENDING'
    THEN GREATEST(0, CEIL(EXTRACT(EPOCH FROM ${bookings.expiresAt} - clock_timestamp()) * 1000))
    ELSE 0 END`.mapWith(Number),
};

function toView(row: BookingRecord, lines: ReservedLine[]): BookingView {
  return {
    id: row.id,
    eventId: row.eventId,
    status: row.holdLapsed ? 'EXPIRED' : row.status,
    items: lines,
    totalCents: row.totalCents,
    currency: CURRENCY,
    expiresAt: row.expiresAt,
    holdRemainingMs: row.holdRemainingMs,
    createdAt: row.createdAt,
    confirmedAt: row.confirmedAt,
    paymentReference: row.paymentReference,
    failureReason: row.failureReason,
  };
}

/** Most expensive tier first, the order every booking is presented in. */
function inDisplayOrder(lines: ReservedLine[]): ReservedLine[] {
  return [...lines].sort(
    (a, b) => b.unitPriceCents - a.unitPriceCents || a.tierName.localeCompare(b.tierName),
  );
}

@Injectable()
export class BookingRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Creates the PENDING booking and its lines. The hold deadline is set by the database clock. */
  async insert(tx: Transaction, booking: NewBooking, lines: ReservedLine[]): Promise<BookingView> {
    const [row] = await tx
      .insert(bookings)
      .values({
        id: booking.id,
        userId: booking.userId,
        eventId: booking.eventId,
        status: 'PENDING',
        totalCents: booking.totalCents,
        expiresAt: sql`now() + make_interval(secs => ${booking.holdTtlSeconds})`,
      })
      .returning(bookingColumns);
    if (!row) {
      throw new Error('Inserting a booking returned no row');
    }
    await tx.insert(bookingItems).values(
      lines.map((line) => ({
        bookingId: booking.id,
        tierId: line.tierId,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
      })),
    );
    return toView(row, inDisplayOrder(lines));
  }

  /**
   * Marks the booking paid, in one guarded UPDATE. It matches only while the
   * booking is still PENDING and its hold is still running, so a payment can
   * never confirm tickets that have already gone back on sale.
   */
  async confirm(bookingId: string, paymentReference: string): Promise<boolean> {
    const confirmed = await this.db
      .update(bookings)
      .set({
        status: 'CONFIRMED',
        confirmedAt: sql`now()`,
        paymentReference,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(bookings.id, bookingId),
          eq(bookings.status, 'PENDING'),
          gt(bookings.expiresAt, sql`now()`),
        ),
      )
      .returning({ id: bookings.id });
    return confirmed.length === 1;
  }

  /** Pass `userId` to return the booking only if that user owns it. */
  async find(
    executor: DbExecutor,
    bookingId: string,
    userId?: string,
  ): Promise<BookingView | undefined> {
    const [row] = await executor
      .select(bookingColumns)
      .from(bookings)
      .where(
        and(
          eq(bookings.id, bookingId),
          userId === undefined ? undefined : eq(bookings.userId, userId),
        ),
      );
    if (!row) {
      return undefined;
    }
    const lines = await this.linesByBooking(executor, [row.id]);
    return toView(row, lines.get(row.id) ?? []);
  }

  async listForUser(userId: string): Promise<BookingView[]> {
    const rows = await this.db
      .select(bookingColumns)
      .from(bookings)
      .where(eq(bookings.userId, userId))
      .orderBy(desc(bookings.createdAt), desc(bookings.id))
      .limit(MAX_LISTED_BOOKINGS);
    // One query for the lines of every listed booking, not one per booking.
    const lines = await this.linesByBooking(
      this.db,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toView(row, lines.get(row.id) ?? []));
  }

  private async linesByBooking(
    executor: DbExecutor,
    bookingIds: string[],
  ): Promise<Map<string, ReservedLine[]>> {
    const linesByBooking = new Map<string, ReservedLine[]>();
    if (bookingIds.length === 0) {
      return linesByBooking;
    }
    const rows = await executor
      .select({
        bookingId: bookingItems.bookingId,
        tierId: bookingItems.tierId,
        tierName: ticketTiers.name,
        quantity: bookingItems.quantity,
        unitPriceCents: bookingItems.unitPriceCents,
      })
      .from(bookingItems)
      .innerJoin(ticketTiers, eq(ticketTiers.id, bookingItems.tierId))
      .where(inArray(bookingItems.bookingId, bookingIds))
      .orderBy(desc(bookingItems.unitPriceCents), asc(ticketTiers.name));
    for (const { bookingId, ...line } of rows) {
      const lines = linesByBooking.get(bookingId) ?? [];
      lines.push(line);
      linesByBooking.set(bookingId, lines);
    }
    return linesByBooking;
  }
}
