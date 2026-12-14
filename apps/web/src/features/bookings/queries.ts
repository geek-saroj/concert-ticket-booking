import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelBooking,
  getBooking,
  listBookings,
  payForBooking,
  type ReserveInput,
  reserveTickets,
} from '../../api/bookings.ts';
import type { Booking, PaymentToken } from '../../api/types.ts';
import { catalogKeys } from '../catalog/queries.ts';
import { useSession } from '../session/SessionProvider.tsx';

const PENDING_BOOKING_POLL_MS = 5_000;

export const bookingKeys = {
  list: (userId: string) => ['bookings', userId] as const,
  detail: (userId: string, bookingId: string) => ['bookings', userId, bookingId] as const,
};

export function useMyBookings() {
  const { user } = useSession();
  return useQuery({
    queryKey: bookingKeys.list(user.id),
    queryFn: ({ signal }) => listBookings(user.id, signal),
  });
}

export function useBooking(bookingId: string) {
  const { user } = useSession();
  return useQuery({
    queryKey: bookingKeys.detail(user.id, bookingId),
    queryFn: ({ signal }) => getBooking(user.id, bookingId, signal),
    // A hold can end on the server at any moment (expiry, payment in another tab), so keep watching it.
    refetchInterval: (query) =>
      query.state.data?.status === 'PENDING' ? PENDING_BOOKING_POLL_MS : false,
  });
}

/** Holds tickets. Safe to retry: every attempt for one order carries the same idempotency key. */
export function useReserveTickets() {
  const { user } = useSession();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ idempotencyKey, ...input }: ReserveInput & { idempotencyKey: string }) =>
      reserveTickets(user.id, idempotencyKey, input),
    onSuccess: (booking) => {
      queryClient.setQueryData(bookingKeys.detail(user.id, booking.id), booking);
    },
    // Succeed or fail, stock may have moved: show the buyer the current counts.
    onSettled: (_booking, _error, { eventId }) =>
      queryClient.invalidateQueries({ queryKey: catalogKeys.availability(eventId) }),
  });
}

export function usePayForBooking(booking: Booking) {
  return useBookingAction(booking, (userId, paymentToken: PaymentToken) =>
    payForBooking(userId, booking.id, paymentToken),
  );
}

export function useCancelBooking(booking: Booking) {
  return useBookingAction(booking, (userId) => cancelBooking(userId, booking.id));
}

/**
 * A change to one booking. On success the server's answer replaces the cached
 * booking. On failure the booking is reloaded, because a failed payment or a
 * lapsed hold changes its state too.
 */
function useBookingAction<Input = void>(
  booking: Booking,
  action: (userId: string, input: Input) => Promise<Booking>,
) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const detailKey = bookingKeys.detail(user.id, booking.id);

  return useMutation({
    mutationFn: (input: Input) => action(user.id, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(detailKey, updated);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: detailKey }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: bookingKeys.list(user.id), exact: true }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.availability(booking.eventId) }),
      ]),
  });
}
