import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Kept in one file with no relative imports so drizzle-kit can load it directly.

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const bookingStatus = pgEnum('booking_status', [
  'PENDING',
  'CONFIRMED',
  'PAYMENT_FAILED',
  'CANCELLED',
  'EXPIRED',
]);

export const events = pgTable('events', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  venue: text('venue').notNull(),
  startsAt: timestamptz('starts_at').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

export const ticketTiers = pgTable(
  'ticket_tiers',
  {
    id: uuid('id').primaryKey(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    name: text('name').notNull(),
    priceCents: integer('price_cents').notNull(),
    totalQuantity: integer('total_quantity').notNull(),
    availableQuantity: integer('available_quantity').notNull(),
  },
  (table) => [
    // Also serves lookups by event_id, its leading column.
    unique('ticket_tiers_event_name_key').on(table.eventId, table.name),
    check('ticket_tiers_price_positive', sql`${table.priceCents} > 0`),
    // Last line of defence against overselling and double release: the database
    // refuses any write that would take stock below zero or above capacity.
    check(
      'ticket_tiers_available_within_capacity',
      sql`${table.availableQuantity} >= 0 AND ${table.availableQuantity} <= ${table.totalQuantity}`,
    ),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    status: bookingStatus('status').notNull(),
    totalCents: integer('total_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    /** Hold deadline. Always compared against the database clock. */
    expiresAt: timestamptz('expires_at').notNull(),
    confirmedAt: timestamptz('confirmed_at'),
    paymentReference: text('payment_reference'),
    failureReason: text('failure_reason'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (table) => [
    check('bookings_total_positive', sql`${table.totalCents} > 0`),
    check(
      'bookings_confirmed_has_payment',
      sql`${table.status} <> 'CONFIRMED' OR (${table.confirmedAt} IS NOT NULL AND ${table.paymentReference} IS NOT NULL)`,
    ),
    index('bookings_user_created_idx').on(table.userId, table.createdAt.desc()),
    // Only live holds are indexed, so the expiry sweep stays cheap as history grows.
    index('bookings_pending_expiry_idx')
      .on(table.expiresAt)
      .where(sql`${table.status} = 'PENDING'`),
  ],
);

export const bookingItems = pgTable(
  'booking_items',
  {
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    tierId: uuid('tier_id')
      .notNull()
      .references(() => ticketTiers.id),
    quantity: integer('quantity').notNull(),
    /** Price at the time of booking; later price changes never alter an order. */
    unitPriceCents: integer('unit_price_cents').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.bookingId, table.tierId] }),
    check('booking_items_quantity_positive', sql`${table.quantity} > 0`),
    check('booking_items_unit_price_positive', sql`${table.unitPriceCents} > 0`),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: uuid('user_id').notNull(),
    key: text('key').notNull(),
    /** Fingerprint of the request body, to detect a key reused for a different request. */
    requestHash: text('request_hash').notNull(),
    /** Set in the same transaction that creates the booking, so it is never null once visible. */
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (table) => [
    // The primary key is what makes a retried request block, then replay.
    primaryKey({ columns: [table.userId, table.key] }),
    index('idempotency_keys_created_idx').on(table.createdAt),
  ],
);
