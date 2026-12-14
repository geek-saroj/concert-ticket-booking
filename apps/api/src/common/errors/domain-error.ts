export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'PAYMENT_DECLINED'
  | 'NOT_FOUND'
  | 'EVENT_NOT_FOUND'
  | 'BOOKING_NOT_FOUND'
  | 'INSUFFICIENT_INVENTORY'
  | 'HOLD_EXPIRED'
  | 'BOOKING_NOT_PAYABLE'
  | 'BOOKING_NOT_CANCELLABLE'
  | 'PAYLOAD_TOO_LARGE'
  | 'TIER_NOT_FOUND'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR'
  | 'SERVICE_BUSY'
  | 'BOOKINGS_PAUSED'
  | 'PAYMENT_UNAVAILABLE';

/**
 * A business-rule failure. It knows nothing about HTTP; the transport layer
 * decides how each code is presented.
 */
export abstract class DomainError extends Error {
  abstract readonly code: ErrorCode;

  constructor(
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export interface FieldError {
  path: string;
  message: string;
}

export class ValidationFailedError extends DomainError {
  readonly code = 'VALIDATION_FAILED';

  constructor(readonly errors: FieldError[]) {
    super('The request is invalid.');
  }
}

export class UnauthenticatedError extends DomainError {
  readonly code = 'UNAUTHENTICATED';

  constructor() {
    super('A valid X-User-Id header is required.');
  }
}

/** A transient condition: the request was not applied and is safe to retry. */
export class ServiceBusyError extends DomainError {
  readonly code = 'SERVICE_BUSY';
}
