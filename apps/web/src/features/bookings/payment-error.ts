import { ApiError } from '../../api/client.ts';
import type { ErrorSummary } from '../catalog/reserve-error.ts';

/** Turns a failed payment or cancellation into words a buyer can act on. */
export function describeBookingActionError(error: unknown): ErrorSummary {
  if (error instanceof ApiError && error.code === 'PAYMENT_UNAVAILABLE') {
    return {
      title: "The payment service didn't respond",
      lines: ['Your tickets are still held. You can try again.'],
    };
  }
  if (error instanceof ApiError && error.code === 'PAYMENT_DECLINED') {
    return { title: 'Your payment was declined', lines: ['No money was taken.'] };
  }
  return {
    title: 'That did not work',
    lines: [error instanceof Error ? error.message : 'Please try again.'],
  };
}
