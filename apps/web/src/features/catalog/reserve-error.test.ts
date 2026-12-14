import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../../api/client.ts';
import { describeReserveError } from './reserve-error.ts';

const apiError = (status: number, code: string, details?: Record<string, unknown>) =>
  new ApiError({
    type: 'about:blank',
    title: 'Error',
    status,
    code,
    detail: `${code} detail`,
    details,
  });

describe('describeReserveError', () => {
  it('names every tier that ran short, saying how many are left', () => {
    const error = apiError(409, 'INSUFFICIENT_INVENTORY', {
      shortages: [
        { tierId: 't1', tierName: 'VIP', requested: 2, available: 1 },
        { tierId: 't2', tierName: 'Front Row', requested: 1, available: 0 },
      ],
    });

    expect(describeReserveError(error)).toEqual({
      title: 'Some of those tickets are no longer available',
      lines: ['VIP: only 1 left', 'Front Row: sold out'],
    });
  });

  it('explains a paused sale', () => {
    expect(describeReserveError(apiError(503, 'BOOKINGS_PAUSED')).title).toBe(
      'Bookings are paused for a moment',
    );
  });

  it('explains a rate limit', () => {
    expect(describeReserveError(apiError(429, 'RATE_LIMITED')).title).toBe(
      'Too many attempts in a short time',
    );
  });

  it("falls back to the server's own explanation for other errors", () => {
    expect(describeReserveError(apiError(422, 'TIER_NOT_FOUND'))).toEqual({
      title: "We couldn't reserve your tickets",
      lines: ['TIER_NOT_FOUND detail'],
    });
  });

  it('tells the buyer when the server could not be reached', () => {
    expect(describeReserveError(new NetworkError()).lines).toEqual([
      'The server could not be reached. Check your connection and try again.',
    ]);
  });
});
