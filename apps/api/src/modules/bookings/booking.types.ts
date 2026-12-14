import type { ReservedLine } from '../catalog/ticket-inventory.js';

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'CANCELLED' | 'EXPIRED';

export const CURRENCY = 'USD';

/** A booking as the rest of the application and the API see it. */
export interface BookingView {
  id: string;
  eventId: string;
  /** A PENDING booking whose hold has lapsed is already reported as EXPIRED. */
  status: BookingStatus;
  items: ReservedLine[];
  totalCents: number;
  currency: typeof CURRENCY;
  expiresAt: Date;
  /** Milliseconds until the hold lapses, by the database clock. 0 unless the booking is PENDING. */
  holdRemainingMs: number;
  createdAt: Date;
  confirmedAt: Date | null;
  paymentReference: string | null;
  failureReason: string | null;
}
