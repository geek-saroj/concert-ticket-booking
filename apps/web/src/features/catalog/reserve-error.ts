import { ApiError } from '../../api/client.ts';
import type { StockShortage } from '../../api/types.ts';

export interface ErrorSummary {
  title: string;
  lines: string[];
}

/** Turns a failed reservation into words a buyer can act on. */
export function describeReserveError(error: unknown): ErrorSummary {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'INSUFFICIENT_INVENTORY':
        return {
          title: 'Some of those tickets are no longer available',
          lines: shortagesOf(error).map(describeShortage),
        };
      case 'BOOKINGS_PAUSED':
        return { title: 'Bookings are paused for a moment', lines: ['Please try again shortly.'] };
      case 'RATE_LIMITED':
        return {
          title: 'Too many attempts in a short time',
          lines: ['Please wait a moment, then try again.'],
        };
    }
  }
  return {
    title: "We couldn't reserve your tickets",
    lines: [error instanceof Error ? error.message : 'Please try again.'],
  };
}

function shortagesOf(error: ApiError): StockShortage[] {
  const shortages = error.problem.details?.shortages;
  return Array.isArray(shortages) ? (shortages as StockShortage[]) : [];
}

function describeShortage({ tierName, available }: StockShortage): string {
  return available === 0 ? `${tierName}: sold out` : `${tierName}: only ${available} left`;
}
