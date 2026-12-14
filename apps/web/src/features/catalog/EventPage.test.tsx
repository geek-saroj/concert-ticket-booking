import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { EventAvailability, EventDetail } from '../../api/types.ts';
import { mockApi, problem } from '../../test/mock-api.ts';
import { renderPage } from '../../test/render.tsx';
import { MOCK_USERS } from '../session/mock-users.ts';
import { EventPage } from './EventPage.tsx';

const EVENT: EventDetail = {
  id: 'e1',
  name: 'Aurora Nights',
  venue: 'Skyline Arena, New York',
  startsAt: '2027-03-20T00:00:00.000Z',
  currency: 'USD',
  maxTicketsPerTier: 8,
  tiers: [
    { id: 'vip', name: 'VIP', priceCents: 10_000, totalQuantity: 50 },
    { id: 'front', name: 'Front Row', priceCents: 5_000, totalQuantity: 150 },
    { id: 'ga', name: 'General Admission', priceCents: 1_000, totalQuantity: 800 },
  ],
};

const availability = (vip: number, front: number, ga: number): EventAvailability => ({
  eventId: 'e1',
  asOf: '2026-12-12T10:00:00.000Z',
  tiers: [
    { tierId: 'vip', availableQuantity: vip },
    { tierId: 'front', availableQuantity: front },
    { tierId: 'ga', availableQuantity: ga },
  ],
});

const EVENT_URL = 'GET /api/v1/events/e1';
const AVAILABILITY_URL = 'GET /api/v1/events/e1/availability';
const RESERVE_URL = 'POST /api/v1/bookings';

const renderEventPage = () =>
  renderPage(<EventPage />, { route: '/events/e1', path: '/events/:eventId' });
const tier = async (name: string) => within(await screen.findByRole('article', { name }));
const add = async (name: string, times = 1) => {
  const button = (await tier(name)).getByRole('button', { name: `Add one ${name} ticket` });
  for (let click = 0; click < times; click += 1) {
    await userEvent.click(button);
  }
};
const reserveButton = () => screen.getByRole('button', { name: /reserve/i });

describe('EventPage', () => {
  it('shows each tier with its price and how many tickets are left', async () => {
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 0, 120) },
    });

    renderEventPage();

    expect(await screen.findByRole('heading', { name: 'Aurora Nights' })).toBeVisible();
    expect((await tier('VIP')).getByText('$100.00')).toBeVisible();
    expect((await tier('VIP')).getByText('Only 5 left')).toBeVisible();
    expect((await tier('Front Row')).getByText('$50.00')).toBeVisible();
    expect((await tier('Front Row')).getByText('Sold out')).toBeVisible();
    expect((await tier('General Admission')).getByText('$10.00')).toBeVisible();
    expect((await tier('General Admission')).getByText('120 available')).toBeVisible();
  });

  it('does not let a sold-out tier be selected', async () => {
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 0, 120) },
    });

    renderEventPage();

    const frontRow = await tier('Front Row');
    expect(frontRow.getByRole('button', { name: 'Add one Front Row ticket' })).toBeDisabled();
  });

  it('stops at the number of tickets left', async () => {
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(1, 10, 10) },
    });
    renderEventPage();

    await add('VIP');

    expect((await tier('VIP')).getByRole('button', { name: 'Add one VIP ticket' })).toBeDisabled();
  });

  it('totals the order as tickets are added', async () => {
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 5, 120) },
    });
    renderEventPage();

    await add('VIP', 2);
    await add('General Admission');

    const summary = within(screen.getByRole('region', { name: 'Your order' }));
    expect(summary.getByText('2 × VIP')).toBeVisible();
    expect(summary.getByText('$200.00')).toBeVisible();
    expect(summary.getByText('1 × General Admission')).toBeVisible();
    expect(summary.getByText('$210.00')).toBeVisible();
  });

  it('cannot reserve an empty order', async () => {
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 5, 120) },
    });
    renderEventPage();
    await tier('VIP');

    expect(reserveButton()).toBeDisabled();
  });

  it('reserves the selected tickets for the current user and opens the checkout', async () => {
    const { calls } = mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 5, 120) },
      [RESERVE_URL]: { status: 201, body: { id: 'b1', eventId: 'e1', status: 'PENDING' } },
    });
    renderEventPage();
    await add('VIP', 2);
    await add('General Admission');

    await userEvent.click(reserveButton());

    expect(await screen.findByTestId('location')).toHaveTextContent('/bookings/b1');
    const request = calls.find((call) => call.route === RESERVE_URL);
    expect(request?.body).toEqual({
      eventId: 'e1',
      items: [
        { tierId: 'vip', quantity: 2 },
        { tierId: 'ga', quantity: 1 },
      ],
    });
    expect(request?.headers.get('X-User-Id')).toBe(MOCK_USERS[0]?.id);
    expect(request?.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('explains which tickets ran out and shows the new availability', async () => {
    let available = availability(5, 5, 120);
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: () => ({ body: available }),
      [RESERVE_URL]: () => {
        available = availability(1, 5, 120);
        return problem(409, 'INSUFFICIENT_INVENTORY', {
          details: {
            shortages: [{ tierId: 'vip', tierName: 'VIP', requested: 2, available: 1 }],
          },
        });
      },
    });
    renderEventPage();
    await add('VIP', 2);

    await userEvent.click(reserveButton());

    expect(await screen.findByText('VIP: only 1 left')).toBeVisible();
    expect(await screen.findByText('We adjusted your order')).toBeVisible();
    expect(await (await tier('VIP')).findByText('Only 1 left')).toBeVisible();
    const summary = within(screen.getByRole('region', { name: 'Your order' }));
    expect(await summary.findByText('1 × VIP')).toBeVisible();
  });

  it('sends the same Idempotency-Key when the buyer retries an order that got no answer', async () => {
    let attempts = 0;
    const { calls } = mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 5, 120) },
      [RESERVE_URL]: () => {
        attempts += 1;
        return attempts === 1
          ? new TypeError('Failed to fetch')
          : { status: 201, body: { id: 'b1', eventId: 'e1', status: 'PENDING' } };
      },
    });
    renderEventPage();
    await add('VIP');

    await userEvent.click(reserveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be reached');
    await userEvent.click(reserveButton());

    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent('/bookings/b1');
    });
    const keys = calls
      .filter((call) => call.route === RESERVE_URL)
      .map((call) => call.headers.get('Idempotency-Key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('uses a new Idempotency-Key once the order changes', async () => {
    const { calls } = mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: { body: availability(5, 5, 120) },
      [RESERVE_URL]: () => new TypeError('Failed to fetch'),
    });
    renderEventPage();
    await add('VIP');
    await userEvent.click(reserveButton());
    await screen.findByRole('alert');

    await add('VIP');
    await userEvent.click(reserveButton());

    await waitFor(() => {
      expect(calls.filter((call) => call.route === RESERVE_URL)).toHaveLength(2);
    });
    const keys = calls
      .filter((call) => call.route === RESERVE_URL)
      .map((call) => call.headers.get('Idempotency-Key'));
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('says so, and offers a retry, when the ticket counts cannot be loaded', async () => {
    let failing = true;
    mockApi({
      [EVENT_URL]: { body: EVENT },
      [AVAILABILITY_URL]: () =>
        failing ? problem(500, 'INTERNAL_ERROR') : { body: availability(5, 5, 120) },
    });
    renderEventPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not check how many tickets are left',
    );
    failing = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await (await tier('VIP')).findByText('Only 5 left')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says so when the concert does not exist', async () => {
    mockApi({
      [EVENT_URL]: problem(404, 'EVENT_NOT_FOUND'),
      [AVAILABILITY_URL]: problem(404, 'EVENT_NOT_FOUND'),
    });

    renderEventPage();

    expect(await screen.findByText('This concert could not be found.')).toBeVisible();
  });
});
