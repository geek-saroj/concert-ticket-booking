import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

// Buckets bracket the 500 ms booking latency target.
const LATENCY_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

/**
 * Business and HTTP metrics. Logs explain one request after the fact; these
 * counters are what an alert can watch (bookings per minute, failures by reason).
 */
@Injectable()
export class MetricsService {
  // A registry per application instance, so several instances can coexist in one process (tests).
  readonly registry = new Registry();

  readonly httpRequestDuration = new Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration by method, route template and status',
    labelNames: ['method', 'route', 'status'],
    buckets: LATENCY_BUCKETS_SECONDS,
    registers: [this.registry],
  });

  readonly bookingsReserved = this.counter('bookings_reserved_total', 'Holds created');

  readonly bookingsRejected = this.counter(
    'bookings_rejected_total',
    'Reservation attempts rejected, by reason',
    ['reason'],
  );

  readonly bookingsConfirmed = this.counter('bookings_confirmed_total', 'Bookings paid for');

  readonly paymentsDeclined = this.counter('payments_declined_total', 'Payments declined');

  readonly holdsReleased = this.counter(
    'booking_holds_released_total',
    'Holds released back to stock, by outcome',
    ['outcome'],
  );

  readonly idempotentReplays = this.counter(
    'idempotent_replays_total',
    'Reservation requests answered from an earlier attempt with the same key',
  );

  readonly cacheRequests = this.counter('cache_requests_total', 'Cache reads, by result', [
    'result',
  ]);

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  private counter(name: string, help: string, labelNames: string[] = []): Counter {
    return new Counter({ name, help, labelNames, registers: [this.registry] });
  }
}
