import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Booking } from '../../api/types.ts';
import { mockApi, problem } from '../../test/mock-api.ts';
import { renderPage } from '../../test/render.tsx';
import { MOCK_USERS } from '../session/mock-users.ts';
import { CheckoutPage } from './CheckoutPage.tsx';

const BOOKING_URL = 'GET /api/v1/bookings/b1';
const PAY_URL = 'POST /api/v1/bookings/b1/pay';
const CANCEL_URL = 'POST /api/v1/bookings/b1/cancel';
const EVENT_URL = 'GET /api/v1/events/e1';
const EVENT = { body: { id: 'e1', name: 'Aurora Nights', venue: 'Skyline Arena', tiers: [] } };

function booking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: 'b1',
    eventId: 'e1',
    status: 'PENDING',
    items: [{ tierId: 'vip', tierName: 'VIP', quantity: 2, unitPriceCents: 10_000 }],
    totalCents: 20_000,
    currency: 'USD',
    expiresAt: new Date(Date.now() + 299_000).toISOString(),
    holdRemainingMs: 299_000,
    createdAt: new Date().toISOString(),
    confirmedAt: null,
    paymentReference: null,
    failureReason: null,
    ...overrides,
  };
}

const renderCheckout = () =>
  renderPage(<CheckoutPage />, { route: '/bookings/b1', path: '/bookings/:bookingId' });
const payButton = () => screen.findByRole('button', { name: 'Pay $200.00' });

describe('CheckoutPage', () => {
  it('shows a held booking with its time left, its total and a way to pay', async () => {
    mockApi({ [BOOKING_URL]: { body: booking() }, [EVENT_URL]: EVENT });

    renderCheckout();

    expect(await screen.findByRole('heading', { name: 'Complete your booking' })).toBeVisible();
    expect(screen.getByRole('timer')).toHaveTextContent('4:59');
    expect(screen.getByText('2 × VIP')).toBeVisible();
    expect(await payButton()).toBeEnabled();
    expect(await screen.findByText('Aurora Nights')).toBeVisible();
  });

  it('confirms the booking when the simulated payment is approved', async () => {
    const { calls } = mockApi({
      [BOOKING_URL]: { body: booking() },
      [EVENT_URL]: EVENT,
      [PAY_URL]: {
        body: booking({
          status: 'CONFIRMED',
          confirmedAt: new Date().toISOString(),
          paymentReference: 'sim_b1',
        }),
      },
    });
    renderCheckout();

    await userEvent.click(await payButton());

    expect(await screen.findByRole('heading', { name: 'Booking confirmed' })).toBeVisible();
    expect(screen.getByText('sim_b1')).toBeVisible();
    const payment = calls.find((call) => call.route === PAY_URL);
    expect(payment?.body).toEqual({ paymentToken: 'tok_approve' });
    expect(payment?.headers.get('X-User-Id')).toBe(MOCK_USERS[0]?.id);
  });

  it('says the tickets were released when the simulated payment is declined', async () => {
    let current = booking();
    const { calls } = mockApi({
      [BOOKING_URL]: () => ({ body: current }),
      [EVENT_URL]: EVENT,
      [PAY_URL]: () => {
        current = booking({ status: 'PAYMENT_FAILED', failureReason: 'card_declined' });
        return problem(402, 'PAYMENT_DECLINED', { details: { reason: 'card_declined' } });
      },
    });
    renderCheckout();
    await userEvent.click(await screen.findByRole('radio', { name: 'Decline payment' }));

    await userEvent.click(await payButton());

    expect(await screen.findByRole('heading', { name: 'Payment declined' })).toBeVisible();
    expect(screen.getByText(/tickets have been released/i)).toBeVisible();
    expect(calls.find((call) => call.route === PAY_URL)?.body).toEqual({
      paymentToken: 'tok_decline',
    });
  });

  it('keeps the hold and lets the buyer retry when the payment provider does not respond', async () => {
    const { calls } = mockApi({
      [BOOKING_URL]: { body: booking() },
      [EVENT_URL]: EVENT,
      [PAY_URL]: problem(503, 'PAYMENT_UNAVAILABLE'),
    });
    renderCheckout();
    await userEvent.click(
      await screen.findByRole('radio', { name: 'Payment provider does not respond' }),
    );

    await userEvent.click(await payButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(/tickets are still held/i);
    expect(await payButton()).toBeEnabled();
    expect(calls.find((call) => call.route === PAY_URL)?.body).toEqual({
      paymentToken: 'tok_timeout',
    });
  });

  it('cancels the reservation on request', async () => {
    mockApi({
      [BOOKING_URL]: { body: booking() },
      [EVENT_URL]: EVENT,
      [CANCEL_URL]: { body: booking({ status: 'CANCELLED' }) },
    });
    renderCheckout();

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel reservation' }));

    expect(await screen.findByRole('heading', { name: 'Reservation cancelled' })).toBeVisible();
  });

  it("counts down the time the server says is left, whatever the visitor's clock says", async () => {
    // On a device whose clock runs ten minutes fast, the expiry time looks long past.
    const tenMinutesAgo = new Date(Date.now() - 600_000).toISOString();
    mockApi({
      [BOOKING_URL]: { body: booking({ expiresAt: tenMinutesAgo, holdRemainingMs: 299_000 }) },
      [EVENT_URL]: EVENT,
    });

    renderCheckout();

    expect(await screen.findByRole('heading', { name: 'Complete your booking' })).toBeVisible();
    expect(screen.getByRole('timer')).toHaveTextContent('4:59');
    expect(await payButton()).toBeEnabled();
  });

  it('asks the server again when the countdown ends, and shows its answer', async () => {
    let current = booking({ holdRemainingMs: 0 });
    mockApi({
      [BOOKING_URL]: () => {
        const answer = { body: current };
        current = booking({ status: 'EXPIRED', holdRemainingMs: 0 });
        return answer;
      },
      [EVENT_URL]: EVENT,
    });

    renderCheckout();

    expect(await screen.findByRole('heading', { name: 'Your hold expired' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('keeps the booking payable for as long as the server says it is held', async () => {
    const { calls } = mockApi({
      [BOOKING_URL]: { body: booking({ holdRemainingMs: 0 }) },
      [EVENT_URL]: EVENT,
    });

    renderCheckout();

    await waitFor(() => {
      expect(calls.filter((call) => call.route === BOOKING_URL).length).toBeGreaterThan(1);
    });
    expect(screen.getByRole('heading', { name: 'Complete your booking' })).toBeVisible();
    expect(await payButton()).toBeEnabled();
  });

  it('shows the expired state when the payment arrives too late', async () => {
    let current = booking();
    mockApi({
      [BOOKING_URL]: () => ({ body: current }),
      [EVENT_URL]: EVENT,
      [PAY_URL]: () => {
        current = booking({ status: 'EXPIRED' });
        return problem(409, 'HOLD_EXPIRED');
      },
    });
    renderCheckout();

    await userEvent.click(await payButton());

    expect(await screen.findByRole('heading', { name: 'Your hold expired' })).toBeVisible();
  });

  it('says so when the booking does not exist for this user', async () => {
    mockApi({ [BOOKING_URL]: problem(404, 'BOOKING_NOT_FOUND') });

    renderCheckout();

    expect(await screen.findByText('This booking could not be found.')).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument();
    });
  });
});
