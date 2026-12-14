import { Inject, Injectable, Logger } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import {
  DomainError,
  ServiceBusyError,
  ValidationFailedError,
} from '../../common/errors/domain-error.js';
import { ENV, type Env } from '../../config/env.js';
import {
  DATABASE,
  type Database,
  READ_COMMITTED,
  type Transaction,
} from '../../infrastructure/database/database.types.js';
import { FeatureFlagService } from '../../infrastructure/feature-flags/feature-flag.service.js';
import { MetricsService } from '../../infrastructure/metrics/metrics.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { type TicketLine, TicketInventory } from '../catalog/ticket-inventory.js';
import { BookingHolds } from './booking-holds.js';
import {
  BookingNotCancellableError,
  BookingNotFoundError,
  BookingsPausedError,
  IdempotencyKeyReusedError,
} from './booking.errors.js';
import { BookingRepository } from './booking.repository.js';
import type { BookingView } from './booking.types.js';
import { IdempotencyRepository } from './idempotency.repository.js';
import { requestFingerprint } from './request-fingerprint.js';

export interface ReserveCommand {
  userId: string;
  /** Chosen by the client, unique per booking attempt; retries of one attempt reuse it. */
  idempotencyKey: string;
  eventId: string;
  items: TicketLine[];
}

export interface ReserveResult {
  booking: BookingView;
  /** True when this request was a retry and `booking` is the one the first attempt created. */
  replayed: boolean;
}

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly bookings: BookingRepository,
    private readonly idempotency: IdempotencyRepository,
    private readonly inventory: TicketInventory,
    private readonly holds: BookingHolds,
    private readonly catalog: CatalogService,
    private readonly flags: FeatureFlagService,
    private readonly metrics: MetricsService,
  ) {}

  /** Holds the requested tickets for the caller until the hold expires or is paid. */
  async reserve(command: ReserveCommand): Promise<ReserveResult> {
    let result: ReserveResult;
    try {
      await this.assertBookingsOpen();
      this.assertWithinPurchaseLimit(command.items);
      result = await this.db.transaction(
        (tx) => this.reserveInTransaction(tx, command),
        READ_COMMITTED,
      );
    } catch (error) {
      this.metrics.bookingsRejected.inc({
        reason: error instanceof DomainError ? error.code : 'ERROR',
      });
      throw error;
    }

    if (result.replayed) {
      this.metrics.idempotentReplays.inc();
      return result;
    }
    this.metrics.bookingsReserved.inc();
    this.logger.log(
      { bookingId: result.booking.id, userId: command.userId, eventId: command.eventId },
      'Tickets held',
    );
    // After the commit, so readers never cache stock that might still roll back.
    await this.catalog.invalidateAvailability([command.eventId]);
    return result;
  }

  /** Gives the held tickets back. Safe to repeat: cancelling a cancelled booking changes nothing. */
  async cancel(userId: string, bookingId: string): Promise<BookingView> {
    await this.getBooking(userId, bookingId);
    const released = await this.holds.release(bookingId, 'CANCELLED');
    const booking = await this.getBooking(userId, bookingId);
    if (!released && booking.status !== 'CANCELLED') {
      throw new BookingNotCancellableError(booking.status);
    }
    return booking;
  }

  async getBooking(userId: string, bookingId: string): Promise<BookingView> {
    const booking = await this.bookings.find(this.db, bookingId, userId);
    if (!booking) {
      // Also the answer for someone else's booking: its existence is not revealed.
      throw new BookingNotFoundError(bookingId);
    }
    return booking;
  }

  listBookings(userId: string): Promise<BookingView[]> {
    return this.bookings.listForUser(userId);
  }

  /**
   * The reservation is one READ COMMITTED transaction: the idempotency key, the
   * stock decrement and the booking commit together or not at all.
   */
  private async reserveInTransaction(
    tx: Transaction,
    command: ReserveCommand,
  ): Promise<ReserveResult> {
    const { userId, idempotencyKey, eventId, items } = command;
    const fingerprint = requestFingerprint(eventId, items);

    // 1. Idempotency. Claiming the key is the first statement, so a retry of this
    //    request (double click, client timeout, proxy retry) waits on the key
    //    until we finish. If we commit, the retry finds the key taken and gets
    //    our booking back instead of holding tickets a second time. If we roll
    //    back, the key vanishes with us and the retry runs as a first attempt.
    const claimed = await this.idempotency.claim(tx, userId, idempotencyKey, fingerprint);
    if (!claimed) {
      return { booking: await this.replay(tx, command, fingerprint), replayed: true };
    }

    // 2. Stock. Locks the tier rows, checks them and decrements (see TicketInventory).
    const lines = await this.inventory.reserve(tx, eventId, items);

    // 3. The booking, at the prices read under the lock.
    const totalCents = lines.reduce(
      (total, line) => total + line.quantity * line.unitPriceCents,
      0,
    );
    const booking = await this.bookings.insert(
      tx,
      { id: uuidv7(), userId, eventId, totalCents, holdTtlSeconds: this.env.HOLD_TTL_SECONDS },
      lines,
    );
    await this.idempotency.linkBooking(tx, userId, idempotencyKey, booking.id);
    return { booking, replayed: false };
  }

  private async replay(
    tx: Transaction,
    command: ReserveCommand,
    fingerprint: string,
  ): Promise<BookingView> {
    const original = await this.idempotency.find(tx, command.userId, command.idempotencyKey);
    if (original && original.requestHash !== fingerprint) {
      throw new IdempotencyKeyReusedError();
    }
    const booking = original?.bookingId
      ? await this.bookings.find(tx, original.bookingId)
      : undefined;
    if (!booking) {
      // A key and its booking commit together, so this should be unreachable. If it
      // ever happens, a retry is the safe answer: nothing has been booked here.
      throw new ServiceBusyError('The original request is still being processed.');
    }
    return booking;
  }

  private async assertBookingsOpen(): Promise<void> {
    if (!(await this.flags.isEnabled('bookings.reserve'))) {
      throw new BookingsPausedError();
    }
  }

  private assertWithinPurchaseLimit(items: TicketLine[]): void {
    const limit = this.env.MAX_TICKETS_PER_TIER;
    const errors = items.flatMap((item, index) =>
      item.quantity > limit
        ? [
            {
              path: `body.items.${index}.quantity`,
              message: `At most ${limit} tickets per tier in one booking.`,
            },
          ]
        : [],
    );
    if (errors.length > 0) {
      throw new ValidationFailedError(errors);
    }
  }
}
