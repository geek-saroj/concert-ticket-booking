import { apiRequest } from './client.ts';
import type { Booking, PaymentToken } from './types.ts';

export interface ReserveInput {
  eventId: string;
  items: { tierId: string; quantity: number }[];
}

export function reserveTickets(
  userId: string,
  idempotencyKey: string,
  input: ReserveInput,
): Promise<Booking> {
  return apiRequest<Booking>('/bookings', { method: 'POST', userId, idempotencyKey, body: input });
}

export function getBooking(
  userId: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<Booking> {
  return apiRequest<Booking>(`/bookings/${bookingId}`, { userId, signal });
}

export async function listBookings(userId: string, signal?: AbortSignal): Promise<Booking[]> {
  const { bookings } = await apiRequest<{ bookings: Booking[] }>('/bookings', { userId, signal });
  return bookings;
}

export function payForBooking(
  userId: string,
  bookingId: string,
  paymentToken: PaymentToken,
): Promise<Booking> {
  return apiRequest<Booking>(`/bookings/${bookingId}/pay`, {
    method: 'POST',
    userId,
    body: { paymentToken },
  });
}

export function cancelBooking(userId: string, bookingId: string): Promise<Booking> {
  return apiRequest<Booking>(`/bookings/${bookingId}/cancel`, { method: 'POST', userId });
}
