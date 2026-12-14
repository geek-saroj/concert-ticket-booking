import { Link } from 'react-router';
import { ErrorState, LoadingState } from '../../components/ui/PageState.tsx';
import { formatEventDate, formatMoney } from '../../lib/format.ts';
import { useEvents } from './queries.ts';

export function EventListPage() {
  const events = useEvents();

  if (events.isPending) {
    return <LoadingState label="Loading concerts…" />;
  }
  if (events.isError) {
    return (
      <ErrorState
        error={events.error}
        notFoundMessage="No concerts were found."
        onRetry={() => void events.refetch()}
      />
    );
  }

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">Upcoming concerts</h1>
      <p className="mt-2 text-slate-600">Pick a concert to see ticket tiers and availability.</p>

      {events.data.length === 0 ? (
        <p className="mt-10 text-slate-600">There are no concerts on sale right now.</p>
      ) : (
        <ul className="mt-8 grid gap-5 sm:grid-cols-2">
          {events.data.map((event) => (
            <li key={event.id}>
              <Link
                to={`/events/${event.id}`}
                className="group block h-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:border-indigo-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <h2 className="text-xl font-semibold text-slate-900 group-hover:text-indigo-700">
                  {event.name}
                </h2>
                <p className="mt-2 text-sm text-slate-600">{event.venue}</p>
                <p className="mt-1 text-sm text-slate-600">
                  <time dateTime={event.startsAt}>{formatEventDate(event.startsAt)}</time>
                </p>
                <p className="mt-4 text-sm font-semibold text-indigo-700">
                  Tickets from {formatMoney(event.fromPriceCents)} →
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
