import {
  BadRequestException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { DomainError, ValidationFailedError } from '../errors/domain-error.js';
import { logLevelFor, toProblem } from './problem-details.js';

class InsufficientStock extends DomainError {
  readonly code = 'INSUFFICIENT_INVENTORY';
}

class BookingsPaused extends DomainError {
  readonly code = 'BOOKINGS_PAUSED';
}

describe('toProblem', () => {
  it('maps a domain error to its HTTP status, code, detail and details', () => {
    const shortages = [{ tierId: 'tier-1', requested: 2, available: 1 }];

    const problem = toProblem(new InsufficientStock('Not enough tickets left', { shortages }));

    expect(problem.status).toBe(409);
    expect(problem.body).toEqual({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'INSUFFICIENT_INVENTORY',
      detail: 'Not enough tickets left',
      details: { shortages },
    });
  });

  it('lists every field error of a validation failure', () => {
    const errors = [{ path: 'items.0.quantity', message: 'Too small' }];

    const problem = toProblem(new ValidationFailedError(errors));

    expect(problem.status).toBe(400);
    expect(problem.body).toMatchObject({ code: 'VALIDATION_FAILED', errors });
  });

  it('hides the internals of an unexpected error', () => {
    const problem = toProblem(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2'));

    expect(problem.status).toBe(500);
    expect(problem.body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(problem.body)).not.toContain('hunter2');
    expect(JSON.stringify(problem.body)).not.toContain('10.0.0.5');
  });

  it.each(['55P03', '57014', '40P01', '40001'])(
    'maps the transient PostgreSQL error %s to 503 with Retry-After',
    (sqlState) => {
      const problem = toProblem(
        Object.assign(new Error('canceling statement'), { code: sqlState }),
      );

      expect(problem.status).toBe(503);
      expect(problem.body.code).toBe('SERVICE_BUSY');
      expect(problem.headers['Retry-After']).toBe('1');
    },
  );

  it('recognises a transient PostgreSQL error wrapped as the cause of another error', () => {
    const driverError = Object.assign(new Error('lock timeout'), { code: '55P03' });

    const problem = toProblem(new Error('Failed query: select ...', { cause: driverError }));

    expect(problem.body.code).toBe('SERVICE_BUSY');
  });

  it('maps a connection-pool acquisition timeout to 503', () => {
    const problem = toProblem(new Error('timeout exceeded when trying to connect'));

    expect(problem.status).toBe(503);
    expect(problem.body.code).toBe('SERVICE_BUSY');
  });

  it('does not treat a permanent PostgreSQL error as retryable', () => {
    const problem = toProblem(Object.assign(new Error('check violation'), { code: '23514' }));

    expect(problem.status).toBe(500);
    expect(problem.headers['Retry-After']).toBeUndefined();
  });

  it('tells clients when to retry a paused booking flow', () => {
    const problem = toProblem(new BookingsPaused('Bookings are temporarily paused'));

    expect(problem.status).toBe(503);
    expect(problem.headers['Retry-After']).toBe('30');
  });

  it('keeps the status of a framework HTTP exception', () => {
    const problem = toProblem(new NotFoundException('Cannot GET /api/v1/nope'));

    expect(problem.status).toBe(404);
    expect(problem.body).toMatchObject({ code: 'NOT_FOUND', title: 'Not Found' });
  });

  it("explains a malformed body in its own words, not the JSON parser's", () => {
    const problem = toProblem(new BadRequestException('Unexpected token } in JSON at position 7'));

    expect(problem).toMatchObject({
      status: 400,
      body: { code: 'BAD_REQUEST', detail: 'The request body could not be parsed.' },
    });
  });

  it('explains an oversized body', () => {
    const problem = toProblem(new PayloadTooLargeException('request entity too large'));

    expect(problem).toMatchObject({
      status: 413,
      body: { code: 'PAYLOAD_TOO_LARGE', detail: 'The request body is too large.' },
    });
  });

  it('explains a rate limit without naming the framework', () => {
    const problem = toProblem(new HttpException('ThrottlerException: Too Many Requests', 429));

    expect(problem).toMatchObject({
      status: 429,
      body: {
        code: 'RATE_LIMITED',
        detail: 'Too many requests. Please wait a moment and try again.',
      },
    });
  });

  it('hides the message of a framework error in the 500 range', () => {
    const problem = toProblem(new ServiceUnavailableException('upstream 10.0.0.5 refused'));

    expect(problem.status).toBe(503);
    expect(JSON.stringify(problem.body)).not.toContain('10.0.0.5');
  });

  it.each([
    ['the server shutting the connection down', { code: '57P01' }, 'terminating connection'],
    ['a connection exception (class 08)', { code: '08006' }, 'connection failure'],
    ['a refused connection', { code: 'ECONNREFUSED' }, 'connect ECONNREFUSED 10.0.0.5:5432'],
    ['a reset connection', { code: 'ECONNRESET' }, 'read ECONNRESET'],
    [
      'a host that cannot be reached',
      { code: 'EHOSTUNREACH' },
      'connect EHOSTUNREACH 10.0.0.5:5432',
    ],
    [
      'a network that cannot be reached',
      { code: 'ENETUNREACH' },
      'connect ENETUNREACH 10.0.0.5:5432',
    ],
    [
      'a database name that does not resolve',
      { code: 'ENOTFOUND' },
      'getaddrinfo ENOTFOUND 10.0.0.5',
    ],
    ['a name lookup that gave no answer', { code: 'EAI_AGAIN' }, 'getaddrinfo EAI_AGAIN 10.0.0.5'],
    ['a connection that ended mid-query', {}, 'Connection terminated unexpectedly'],
    ['a query that got no answer in time', {}, 'Query read timeout'],
  ])('treats %s as retryable and hides the detail', (_case, properties, message) => {
    const problem = toProblem(Object.assign(new Error(message), properties));

    expect(problem.status).toBe(503);
    expect(problem.body.code).toBe('SERVICE_BUSY');
    expect(problem.headers['Retry-After']).toBe('1');
    expect(JSON.stringify(problem.body)).not.toContain('10.0.0.5');
  });

  it('recognises a lost connection reported as the cause of a failed rollback', () => {
    const lost = new Error('Connection terminated unexpectedly');

    const problem = toProblem(new Error('Failed query: rollback', { cause: lost }));

    expect(problem.body.code).toBe('SERVICE_BUSY');
  });
});

describe('logLevelFor', () => {
  it('logs an unexpected failure as an error', () => {
    expect(logLevelFor(toProblem(new Error('boom')))).toBe('error');
  });

  it('logs an expected refusal to serve (busy, paused) as a warning, not an error', () => {
    const busy = Object.assign(new Error('lock timeout'), { code: '55P03' });

    expect(logLevelFor(toProblem(busy))).toBe('warn');
    expect(logLevelFor(toProblem(new BookingsPaused('paused')))).toBe('warn');
  });

  it('does not log a client error', () => {
    expect(logLevelFor(toProblem(new InsufficientStock('sold out')))).toBeUndefined();
    expect(logLevelFor(toProblem(new NotFoundException()))).toBeUndefined();
  });
});
