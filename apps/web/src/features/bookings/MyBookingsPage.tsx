import { Link } from 'react-router';
import type { Booking } from '../../api/types.ts';
import { ErrorState, LoadingState } from '../../components/ui/PageState.tsx';
import { formatEventDate, formatMoney } from '../../lib/format.ts';
import { useEvents } from '../catalog/queries.ts';
import { BookingStatusBadge } from './BookingStatusBadge.tsx';
import { useMyBookings } from './queries.ts';

export function MyBookingsPage() {
  const bookings = useMyBookings();
  const events = useEvents();

  if (bookings.isPending) {
    return <LoadingState label="Loading your bookings…" />;
  }
  if (bookings.isError) {
    return (
      <ErrorState
        error={bookings.error}
        notFoundMessage="Your bookings could not be found."
        onRetry={() => void bookings.refetch()}
      />
    );
  }

  const eventNames = new Map(events.data?.map((event) => [event.id, event.name]));

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">My bookings</h1>

      {bookings.data.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-slate-300 p-10 text-center">
          <p className="text-slate-600">You have no bookings yet.</p>
          <Link className="mt-3 inline-block font-semibold text-indigo-600 hover:underline" to="/">
            Browse concerts
          </Link>
        </div>
      ) : (
        <ul className="mt-8 space-y-4">
          {bookings.data.map((booking) => (
            <li key={booking.id}>
              <BookingRow booking={booking} eventName={eventNames.get(booking.eventId)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BookingRow({ booking, eventName }: { booking: Booking; eventName: string | undefined }) {
  return (
    <Link
      to={`/bookings/${booking.id}`}
      className="block rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">{eventName ?? 'Concert'}</p>
          <p className="mt-1 text-sm text-slate-600">
            {booking.items.map((item) => (
              <span key={item.tierId} className="mr-3 inline-block">
                {item.quantity} × {item.tierName}
              </span>
            ))}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Booked <time dateTime={booking.createdAt}>{formatEventDate(booking.createdAt)}</time>
          </p>
        </div>
        <div className="shrink-0 text-right">
          <BookingStatusBadge status={booking.status} />
          <p className="mt-2 font-semibold tabular-nums text-slate-900">
            {formatMoney(booking.totalCents)}
          </p>
        </div>
      </div>
    </Link>
  );
}
