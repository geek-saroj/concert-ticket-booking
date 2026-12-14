import { STATUS_CODES } from 'node:http';
import { HttpException } from '@nestjs/common';
import { isTransientPgError } from '../../infrastructure/database/pg-error.js';
import {
  DomainError,
  type ErrorCode,
  type FieldError,
  ValidationFailedError,
} from '../errors/domain-error.js';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  PAYMENT_DECLINED: 402,
  NOT_FOUND: 404,
  EVENT_NOT_FOUND: 404,
  BOOKING_NOT_FOUND: 404,
  INSUFFICIENT_INVENTORY: 409,
  HOLD_EXPIRED: 409,
  BOOKING_NOT_PAYABLE: 409,
  BOOKING_NOT_CANCELLABLE: 409,
  PAYLOAD_TOO_LARGE: 413,
  TIER_NOT_FOUND: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_BUSY: 503,
  BOOKINGS_PAUSED: 503,
  PAYMENT_UNAVAILABLE: 503,
};

const UNEXPECTED_ERROR_DETAIL = 'An unexpected error occurred.';

/**
 * Wording for errors the framework raises before a controller runs. Their own
 * messages come from the JSON parser or the rate limiter and are not written
 * for API clients.
 */
const FRAMEWORK_ERROR_DETAILS: Partial<Record<number, string>> = {
  400: 'The request body could not be parsed.',
  413: 'The request body is too large.',
  429: 'Too many requests. Please wait a moment and try again.',
};

const RETRY_AFTER_SECONDS: Partial<Record<ErrorCode, number>> = {
  SERVICE_BUSY: 1,
  PAYMENT_UNAVAILABLE: 5,
  BOOKINGS_PAUSED: 30,
};

/** RFC 9457 problem document, without the per-request members the filter adds. */
export interface ProblemBody {
  type: 'about:blank';
  title: string;
  status: number;
  code: ErrorCode;
  detail: string;
  errors?: FieldError[];
  details?: Record<string, unknown>;
}

export interface Problem {
  status: number;
  headers: Record<string, string>;
  body: ProblemBody;
}

export function toProblem(exception: unknown): Problem {
  if (exception instanceof DomainError) {
    return fromDomainError(exception);
  }
  if (exception instanceof HttpException) {
    return fromHttpException(exception);
  }
  if (isTransientPgError(exception)) {
    return problem('SERVICE_BUSY', 'The service is busy. Please retry shortly.');
  }
  // Anything else is a bug or an outage: never expose its message.
  return problem('INTERNAL_ERROR', UNEXPECTED_ERROR_DETAIL);
}

/**
 * How loudly to log a failure. A bug or an outage is an error. A deliberate
 * refusal to serve (busy, paused, provider down) is a warning. A client's
 * mistake is not this service's problem and is not logged here.
 */
export function logLevelFor(problem: Problem): 'error' | 'warn' | undefined {
  if (problem.body.code === 'INTERNAL_ERROR') {
    return 'error';
  }
  return problem.status >= 500 ? 'warn' : undefined;
}

function fromHttpException(exception: HttpException): Problem {
  const status = exception.getStatus();
  const detail =
    FRAMEWORK_ERROR_DETAILS[status] ??
    (status >= 500 ? UNEXPECTED_ERROR_DETAIL : exception.message);
  return problem(codeForStatus(status), detail, status);
}

function fromDomainError(error: DomainError): Problem {
  const result = problem(error.code, error.message);
  if (error instanceof ValidationFailedError) {
    result.body.errors = error.errors;
  }
  if (error.details) {
    result.body.details = error.details;
  }
  return result;
}

function problem(code: ErrorCode, detail: string, status = STATUS_BY_CODE[code]): Problem {
  const retryAfter = RETRY_AFTER_SECONDS[code];
  return {
    status,
    headers: retryAfter === undefined ? {} : { 'Retry-After': String(retryAfter) },
    body: {
      type: 'about:blank',
      title: STATUS_CODES[status] ?? 'Error',
      status,
      code,
      detail,
    },
  };
}

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return 'UNAUTHENTICATED';
    case 404:
      return 'NOT_FOUND';
    case 413:
      return 'PAYLOAD_TOO_LARGE';
    case 429:
      return 'RATE_LIMITED';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
  }
}
