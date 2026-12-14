// Shapes of the API's JSON, as documented at /api/docs.

export interface EventSummary {
  id: string;
  name: string;
  venue: string;
  startsAt: string;
  fromPriceCents: number;
}

export interface Tier {
  id: string;
  name: string;
  priceCents: number;
  totalQuantity: number;
}

export interface EventDetail {
  id: string;
  name: string;
  venue: string;
  startsAt: string;
  currency: 'USD';
  maxTicketsPerTier: number;
  tiers: Tier[];
}

export interface EventAvailability {
  eventId: string;
  asOf: string;
  tiers: { tierId: string; availableQuantity: number }[];
}

export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'PAYMENT_FAILED' | 'CANCELLED' | 'EXPIRED';

export interface BookingItem {
  tierId: string;
  tierName: string;
  quantity: number;
  unitPriceCents: number;
}

export interface Booking {
  id: string;
  eventId: string;
  status: BookingStatus;
  items: BookingItem[];
  totalCents: number;
  currency: 'USD';
  expiresAt: string;
  /** Milliseconds left on the hold when the server answered; 0 unless PENDING. */
  holdRemainingMs: number;
  createdAt: string;
  confirmedAt: string | null;
  paymentReference: string | null;
  failureReason: string | null;
}

/** Simulated payment outcomes accepted by the API. */
export type PaymentToken = 'tok_approve' | 'tok_decline' | 'tok_timeout';

export interface StockShortage {
  tierId: string;
  tierName: string;
  requested: number;
  available: number;
}

/** RFC 9457 problem document returned for every error. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  instance?: string;
  requestId?: string;
  errors?: { path: string; message: string }[];
  details?: Record<string, unknown>;
}
