import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingService } from '../../src/modules/bookings/booking.service.js';
import { BookingPaymentService } from '../../src/modules/bookings/booking-payment.service.js';
import { BookingRepository } from '../../src/modules/bookings/booking.repository.js';
import type { BookingView } from '../../src/modules/bookings/booking.types.js';
import { HoldExpiryJob } from '../../src/modules/bookings/hold-expiry.job.js';
import { PaymentGateway } from '../../src/modules/payments/payment-gateway.js';
import type { PaymentToken } from '../../src/modules/payments/simulated-payment.gateway.js';
import {
  ALICE,
  BOB,
  errorCode,
  lapseHold,
  race,
  reserveCommand,
  storedStatus,
} from '../support/bookings.js';
import { ControlledPaymentGateway } from '../support/controlled-payment-gateway.js';
import type { Fixture } from '../support/fixtures.js';
import { assertStockInvariant, availableStock } from '../support/invariants.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

const PAYMENT_TIMEOUT_MS = 100;

describe('paying for a booking', () => {
  let testApp: TestApp;
  let bookings: BookingService;
  let payments: BookingPaymentService;
  let fixture: Fixture;

  beforeAll(async () => {
    testApp = await createTestApp({ env: { PAYMENT_TIMEOUT_MS } });
    bookings = testApp.app.get(BookingService);
    payments = testApp.app.get(BookingPaymentService);
  });

  afterAll(async () => {
    await testApp.close();
  });

  beforeEach(async () => {
    fixture = await testApp.reset();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await assertStockInvariant(testApp.db);
  });

  const hold = async (userId = ALICE): Promise<BookingView> => {
    const { booking } = await bookings.reserve(reserveCommand(fixture, { vip: 2 }, { userId }));
    return booking;
  };
  const pay = (booking: BookingView, paymentToken: PaymentToken = 'tok_approve', userId = ALICE) =>
    payments.pay({ userId, bookingId: booking.id, paymentToken });
  const vipStock = () => availableStock(testApp.db, fixture.tiers.vip.id);

  it('confirms the booking when the payment is approved, and the tickets stay sold', async () => {
    const booking = await hold();

    const paid = await pay(booking);

    expect(paid).toMatchObject({
      id: booking.id,
      status: 'CONFIRMED',
      paymentReference: `sim_${booking.id}`,
      failureReason: null,
    });
    expect(paid.confirmedAt).toBeInstanceOf(Date);
    expect(await vipStock()).toBe(8);
  });

  it('puts the tickets back on sale and marks the booking PAYMENT_FAILED when the payment is declined', async () => {
    const booking = await hold();

    const error = await pay(booking, 'tok_decline').catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('PAYMENT_DECLINED');
    expect(await bookings.getBooking(ALICE, booking.id)).toMatchObject({
      status: 'PAYMENT_FAILED',
      failureReason: 'card_declined',
      confirmedAt: null,
    });
    expect(await vipStock()).toBe(10);
  });

  it('keeps the hold when the payment provider does not answer in time, so the buyer can retry', async () => {
    const booking = await hold();

    const startedAt = Date.now();
    const error = await pay(booking, 'tok_timeout').catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('PAYMENT_UNAVAILABLE');
    expect(Date.now() - startedAt).toBeLessThan(PAYMENT_TIMEOUT_MS + 400);
    expect((await bookings.getBooking(ALICE, booking.id)).status).toBe('PENDING');
    expect(await vipStock()).toBe(8);

    const retried = await pay(booking, 'tok_approve');
    expect(retried.status).toBe('CONFIRMED');
  });

  it('returns the already confirmed booking when it is paid again, without charging twice', async () => {
    const booking = await hold();
    const first = await pay(booking);
    const charge = vi.spyOn(testApp.app.get(PaymentGateway), 'charge');

    const second = await pay(booking);

    expect(second).toEqual(first);
    expect(charge).not.toHaveBeenCalled();
  });

  it('settles on one confirmed booking when the same payment arrives 10 times at once', async () => {
    const booking = await hold();

    const { won, lost } = await race(Array.from({ length: 10 }, () => pay(booking)));

    expect(lost).toEqual([]);
    expect(new Set(won.map((paid) => paid.paymentReference))).toEqual(
      new Set([`sim_${booking.id}`]),
    );
    expect(won.every((paid) => paid.status === 'CONFIRMED')).toBe(true);
    expect(await vipStock()).toBe(8);
  });

  it('settles a simultaneous approval and decline on a single outcome with matching stock', async () => {
    const booking = await hold();

    await race([pay(booking, 'tok_approve'), pay(booking, 'tok_decline')]);

    const settled = await bookings.getBooking(ALICE, booking.id);
    expect(['CONFIRMED', 'PAYMENT_FAILED']).toContain(settled.status);
    expect(await vipStock()).toBe(settled.status === 'CONFIRMED' ? 8 : 10);
  });

  it('refuses to charge once the hold has lapsed', async () => {
    const booking = await hold();
    await lapseHold(testApp.db, booking.id);
    const charge = vi.spyOn(testApp.app.get(PaymentGateway), 'charge');

    const error = await pay(booking).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('HOLD_EXPIRED');
    expect(charge).not.toHaveBeenCalled();
  });

  it('refuses to pay for a booking whose payment already failed', async () => {
    const booking = await hold();
    await pay(booking, 'tok_decline').catch(() => undefined);

    const error = await pay(booking).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_PAYABLE');
    expect((error as { details: unknown }).details).toEqual({ status: 'PAYMENT_FAILED' });
    expect(await vipStock()).toBe(10);
  });

  it("does not let a user pay for someone else's booking", async () => {
    const booking = await hold(ALICE);

    const error = await pay(booking, 'tok_approve', BOB).catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_FOUND');
    expect((await bookings.getBooking(ALICE, booking.id)).status).toBe('PENDING');
  });
});

describe('paying while something else changes the booking', () => {
  let testApp: TestApp;
  let bookings: BookingService;
  let payments: BookingPaymentService;
  let expiry: HoldExpiryJob;
  let gateway: ControlledPaymentGateway;
  let fixture: Fixture;

  beforeEach(async () => {
    gateway = new ControlledPaymentGateway();
    testApp = await createTestApp({
      override: (builder) => builder.overrideProvider(PaymentGateway).useValue(gateway),
    });
    bookings = testApp.app.get(BookingService);
    payments = testApp.app.get(BookingPaymentService);
    expiry = testApp.app.get(HoldExpiryJob);
    fixture = await testApp.reset();
  });

  afterEach(async () => {
    await assertStockInvariant(testApp.db);
    await testApp.close();
  });

  const holdAndStartPaying = async () => {
    const { booking } = await bookings.reserve(
      reserveCommand(fixture, { vip: 2 }, { userId: ALICE }),
    );
    const payment = payments.pay({
      userId: ALICE,
      bookingId: booking.id,
      paymentToken: 'tok_approve',
    });
    await gateway.whenChargeStarted();
    return { booking, payment };
  };
  const vipStock = () => availableStock(testApp.db, fixture.tiers.vip.id);

  it('charges with the booking id as the idempotency key, the booking total and USD', async () => {
    const { booking, payment } = await holdAndStartPaying();
    gateway.approve('ref-1');
    await payment;

    expect(gateway.charges).toEqual([
      {
        idempotencyKey: booking.id,
        amountCents: 20_000,
        currency: 'USD',
        paymentToken: 'tok_approve',
      },
    ]);
  });

  it('refunds an approved charge and reports HOLD_EXPIRED when the hold expired during the payment', async () => {
    const { booking, payment } = await holdAndStartPaying();
    await lapseHold(testApp.db, booking.id);
    expect(await expiry.expireOverdueHolds()).toBe(1);
    expect(await vipStock()).toBe(10);

    gateway.approve('ref-late');
    const error = await payment.catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('HOLD_EXPIRED');
    expect(gateway.refunds).toEqual(['ref-late']);
    expect(await storedStatus(testApp.db, booking.id)).toBe('EXPIRED');
    expect(await vipStock()).toBe(10);
  });

  it('does not confirm, and refunds, when the hold ran out during the payment but no sweep has run yet', async () => {
    const { booking, payment } = await holdAndStartPaying();
    await lapseHold(testApp.db, booking.id);

    gateway.approve('ref-late');
    const error = await payment.catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('HOLD_EXPIRED');
    expect(gateway.refunds).toEqual(['ref-late']);
    expect(await storedStatus(testApp.db, booking.id)).toBe('PENDING');
    await expiry.expireOverdueHolds();
    expect(await vipStock()).toBe(10);
  });

  it('refunds an approved charge when the buyer cancelled during the payment', async () => {
    const { booking, payment } = await holdAndStartPaying();
    await bookings.cancel(ALICE, booking.id);

    gateway.approve('ref-cancelled');
    const error = await payment.catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('BOOKING_NOT_PAYABLE');
    expect(gateway.refunds).toEqual(['ref-cancelled']);
    expect(await vipStock()).toBe(10);
  });

  it('returns the confirmed booking when a decline arrives after another payment already confirmed it', async () => {
    const { booking, payment } = await holdAndStartPaying();
    await testApp.app.get(BookingRepository).confirm(booking.id, 'ref-approved-first');

    gateway.decline('card_declined');
    const settled = await payment;

    // The booking is paid: telling the buyer it was declined and released would be false.
    expect(settled).toMatchObject({ status: 'CONFIRMED', paymentReference: 'ref-approved-first' });
    expect(await vipStock()).toBe(8);
  });

  it('does not lock the booking or its tickets while the payment is in flight', async () => {
    const { booking, payment } = await holdAndStartPaying();

    const other = await bookings.reserve(reserveCommand(fixture, { vip: 1 }));
    const read = await bookings.getBooking(ALICE, booking.id);

    expect(other.booking.status).toBe('PENDING');
    expect(read.status).toBe('PENDING');
    gateway.approve('ref-1');
    await expect(payment).resolves.toMatchObject({ status: 'CONFIRMED' });
  });

  it('still reports HOLD_EXPIRED when the refund itself fails', async () => {
    const { booking, payment } = await holdAndStartPaying();
    await lapseHold(testApp.db, booking.id);
    await expiry.expireOverdueHolds();
    gateway.refundError = new Error('refund endpoint down');

    gateway.approve('ref-late');
    const error = await payment.catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('HOLD_EXPIRED');
    expect(gateway.refunds).toEqual(['ref-late']);
  });

  it('stops calling a payment provider that keeps failing, and keeps the hold', async () => {
    const { booking, payment } = await holdAndStartPaying();
    gateway.breakDown();
    expect(errorCode(await payment.catch((caught: unknown) => caught))).toBe('PAYMENT_UNAVAILABLE');
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const failing = payments.pay({
        userId: ALICE,
        bookingId: booking.id,
        paymentToken: 'tok_approve',
      });
      await gateway.whenChargeStarted();
      gateway.breakDown();
      await failing.catch(() => undefined);
    }
    expect(gateway.charges).toHaveLength(5);

    const error = await payments
      .pay({ userId: ALICE, bookingId: booking.id, paymentToken: 'tok_approve' })
      .catch((caught: unknown) => caught);

    expect(errorCode(error)).toBe('PAYMENT_UNAVAILABLE');
    expect(gateway.charges).toHaveLength(5);
    expect((await bookings.getBooking(ALICE, booking.id)).status).toBe('PENDING');
  });
});
