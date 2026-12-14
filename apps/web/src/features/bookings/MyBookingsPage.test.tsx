import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Booking } from '../../api/types.ts';
import { mockApi } from '../../test/mock-api.ts';
import { renderPage } from '../../test/render.tsx';
import { MOCK_USERS } from '../session/mock-users.ts';
import { MyBookingsPage } from './MyBookingsPage.tsx';

const BOOKINGS_URL = 'GET /api/v1/bookings';
const EVENTS_URL = 'GET /api/v1/events';
const EVENTS = {
  body: {
    events: [
      {
        id: 'e1',
        name: 'Aurora Nights',
        venue: 'Skyline Arena',
        startsAt: '2027-03-20T00:00:00Z',
        fromPriceCents: 1_000,
      },
    ],
  },
};

function booking(overrides: Partial<Booking>): Booking {
  return {
    id: 'b1',
    eventId: 'e1',
    status: 'CONFIRMED',
    items: [{ tierId: 'vip', tierName: 'VIP', quantity: 2, unitPriceCents: 10_000 }],
    totalCents: 20_000,
    currency: 'USD',
    expiresAt: '2026-12-12T10:05:00.000Z',
    holdRemainingMs: 0,
    createdAt: '2026-12-12T10:00:00.000Z',
    confirmedAt: '2026-12-12T10:01:00.000Z',
    paymentReference: 'sim_b1',
    failureReason: null,
    ...overrides,
  };
}

const renderBookings = () =>
  renderPage(<MyBookingsPage />, { route: '/bookings', path: '/bookings' });

describe('MyBookingsPage', () => {
  it("lists the current user's bookings with concert, tickets, total and status", async () => {
    const { calls } = mockApi({
      [EVENTS_URL]: EVENTS,
      [BOOKINGS_URL]: {
        body: {
          bookings: [
            booking({
              id: 'b2',
              status: 'PENDING',
              totalCents: 1_000,
              items: [
                { tierId: 'ga', tierName: 'General Admission', quantity: 1, unitPriceCents: 1_000 },
              ],
            }),
            booking({ id: 'b1' }),
          ],
        },
      },
    });

    renderBookings();

    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    const pending = within(rows[0]!);
    expect(pending.getByText('Aurora Nights')).toBeVisible();
    expect(pending.getByText('1 × General Admission')).toBeVisible();
    expect(pending.getByText('$10.00')).toBeVisible();
    expect(pending.getByText('Awaiting payment')).toBeVisible();
    expect(pending.getByRole('link')).toHaveAttribute('href', '/bookings/b2');
    expect(within(rows[1]!).getByText('Confirmed')).toBeVisible();
    expect(calls.find((call) => call.route === BOOKINGS_URL)?.headers.get('X-User-Id')).toBe(
      MOCK_USERS[0]?.id,
    );
  });

  it('invites the user to browse concerts when they have no bookings', async () => {
    mockApi({ [EVENTS_URL]: EVENTS, [BOOKINGS_URL]: { body: { bookings: [] } } });

    renderBookings();

    expect(await screen.findByText('You have no bookings yet.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Browse concerts' })).toHaveAttribute('href', '/');
  });
});
