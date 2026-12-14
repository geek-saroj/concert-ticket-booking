import { DomainError } from '../../common/errors/domain-error.js';
import type { BookingStatus } from './booking.types.js';

export class BookingNotFoundError extends DomainError {
  readonly code = 'BOOKING_NOT_FOUND';

  constructor(bookingId: string) {
    super(`Booking ${bookingId} does not exist.`);
  }
}

export class IdempotencyKeyReusedError extends DomainError {
  readonly code = 'IDEMPOTENCY_KEY_REUSED';

  constructor() {
    super('This Idempotency-Key was already used for a different request. Send a new key.');
  }
}

export class BookingsPausedError extends DomainError {
  readonly code = 'BOOKINGS_PAUSED';

  constructor() {
    super('New bookings are temporarily paused. Please try again shortly.');
  }
}

export class HoldExpiredError extends DomainError {
  readonly code = 'HOLD_EXPIRED';

  constructor() {
    super('The hold on these tickets has expired. Please start a new booking.');
  }
}

export class BookingNotPayableError extends DomainError {
  readonly code = 'BOOKING_NOT_PAYABLE';

  constructor(status: BookingStatus) {
    super(`A booking that is ${status} cannot be paid for.`, { status });
  }
}

export class BookingNotCancellableError extends DomainError {
  readonly code = 'BOOKING_NOT_CANCELLABLE';

  constructor(status: BookingStatus) {
    super(`A booking that is ${status} cannot be cancelled.`, { status });
  }
}

export class PaymentDeclinedError extends DomainError {
  readonly code = 'PAYMENT_DECLINED';

  constructor(reason: string) {
    super('The payment was declined. The tickets have been released.', { reason });
  }
}

export class PaymentUnavailableError extends DomainError {
  readonly code = 'PAYMENT_UNAVAILABLE';

  constructor() {
    super('The payment service is not responding. Your tickets are still held; please try again.');
  }
}
