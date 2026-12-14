import { Inject, Injectable, Logger } from '@nestjs/common';
import { CircuitBreaker } from '../../common/resilience/circuit-breaker.js';
import { withTimeout } from '../../common/resilience/with-timeout.js';
import { ENV, type Env } from '../../config/env.js';
import { MetricsService } from '../../infrastructure/metrics/metrics.service.js';
import { type ChargeResult, PaymentGateway } from '../payments/payment-gateway.js';
import type { PaymentToken } from '../payments/simulated-payment.gateway.js';
import { BookingHolds } from './booking-holds.js';
import {
  BookingNotPayableError,
  HoldExpiredError,
  PaymentDeclinedError,
  PaymentUnavailableError,
} from './booking.errors.js';
import { BookingRepository } from './booking.repository.js';
import { BookingService } from './booking.service.js';
import type { BookingView } from './booking.types.js';

const PROVIDER_FAILURES_BEFORE_OPEN = 5;
const PROVIDER_OPEN_DURATION_MS = 10_000;

export interface PayCommand {
  userId: string;
  bookingId: string;
  paymentToken: PaymentToken;
}

/**
 * Pays for a held booking. The payment provider is called with no transaction
 * open and no row locked; the result is then applied with one guarded write, so
 * a slow provider never holds database resources or blocks other buyers.
 */
@Injectable()
export class BookingPaymentService {
  private readonly logger = new Logger(BookingPaymentService.name);
  private readonly providerBreaker = new CircuitBreaker({
    failureThreshold: PROVIDER_FAILURES_BEFORE_OPEN,
    resetAfterMs: PROVIDER_OPEN_DURATION_MS,
  });

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly bookings: BookingService,
    private readonly repository: BookingRepository,
    private readonly holds: BookingHolds,
    private readonly gateway: PaymentGateway,
    private readonly metrics: MetricsService,
  ) {}

  async pay(command: PayCommand): Promise<BookingView> {
    const booking = await this.bookings.getBooking(command.userId, command.bookingId);
    if (booking.status === 'CONFIRMED') {
      // Paying again is harmless: the booking is returned as it is, with no second charge.
      return booking;
    }
    if (booking.status === 'EXPIRED') {
      throw new HoldExpiredError();
    }
    if (booking.status !== 'PENDING') {
      throw new BookingNotPayableError(booking.status);
    }

    const charge = await this.charge(booking, command.paymentToken);
    if (charge.status === 'declined') {
      return this.settleDeclined(command.userId, booking, charge.reason);
    }
    return this.settleApproved(command.userId, booking, charge.reference);
  }

  private async charge(booking: BookingView, paymentToken: PaymentToken): Promise<ChargeResult> {
    try {
      return await this.providerBreaker.execute(() =>
        withTimeout(
          this.gateway.charge({
            // The booking id: a repeated or concurrent payment of this booking is the same charge.
            idempotencyKey: booking.id,
            amountCents: booking.totalCents,
            currency: booking.currency,
            paymentToken,
          }),
          this.env.PAYMENT_TIMEOUT_MS,
          'payment charge',
        ),
      );
    } catch (error) {
      // Outage, timeout or open circuit: the outcome is unknown, so the hold is
      // left untouched and the buyer can retry while it lasts.
      this.logger.warn({ err: error, bookingId: booking.id }, 'Payment provider unavailable');
      throw new PaymentUnavailableError();
    }
  }

  private async settleApproved(
    userId: string,
    booking: BookingView,
    reference: string,
  ): Promise<BookingView> {
    if (await this.repository.confirm(booking.id, reference)) {
      this.metrics.bookingsConfirmed.inc();
      this.logger.log({ bookingId: booking.id, reference }, 'Booking confirmed');
      return this.bookings.getBooking(userId, booking.id);
    }

    const current = await this.bookings.getBooking(userId, booking.id);
    if (current.status === 'CONFIRMED') {
      // An identical payment finished first. Both used the same idempotency key
      // with the provider, so the buyer was charged once.
      return current;
    }
    // The hold lapsed, or was cancelled, while the provider was charging. The
    // tickets are back on sale, so the money goes back too.
    await this.refund(booking.id, reference);
    throw current.status === 'EXPIRED'
      ? new HoldExpiredError()
      : new BookingNotPayableError(current.status);
  }

  private async settleDeclined(
    userId: string,
    booking: BookingView,
    reason: string,
  ): Promise<BookingView> {
    const released = await this.holds.release(booking.id, 'PAYMENT_FAILED', reason);
    if (!released) {
      const current = await this.bookings.getBooking(userId, booking.id);
      if (current.status === 'CONFIRMED') {
        // Another payment for this booking was approved first, so the booking is paid.
        return current;
      }
    }
    this.metrics.paymentsDeclined.inc();
    throw new PaymentDeclinedError(reason);
  }

  private async refund(bookingId: string, reference: string): Promise<void> {
    try {
      await this.gateway.refund(reference);
      this.logger.warn({ bookingId, reference }, 'Refunded a charge approved after its hold ended');
    } catch (error) {
      // The buyer's answer does not change, but the money is still with us:
      // this line is what reconciliation, and an alert, must pick up.
      this.logger.error(
        { err: error, bookingId, reference },
        'Refund failed; needs reconciliation',
      );
    }
  }
}
