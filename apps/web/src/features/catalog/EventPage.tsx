import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { EventAvailability, EventDetail } from '../../api/types.ts';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { ErrorState, LoadingState } from '../../components/ui/PageState.tsx';
import { formatEventDate } from '../../lib/format.ts';
import { useReserveTickets } from '../bookings/queries.ts';
import { useIdempotencyKey } from '../bookings/useIdempotencyKey.ts';
import {
  cartFingerprint,
  cartLines,
  cartTotalCents,
  fitToAvailability,
  maxSelectable,
  type Quantities,
  withQuantity,
} from './cart.ts';
import { OrderSummary } from './OrderSummary.tsx';
import { useAvailability, useEvent } from './queries.ts';
import { describeReserveError } from './reserve-error.ts';
import { TierCard } from './TierCard.tsx';

export function EventPage() {
  const { eventId = '' } = useParams();
  const event = useEvent(eventId);
  const availability = useAvailability(eventId);

  if (event.isPending) {
    return <LoadingState label="Loading concert…" />;
  }
  if (event.isError) {
    return (
      <ErrorState
        error={event.error}
        notFoundMessage="This concert could not be found."
        onRetry={() => void event.refetch()}
      >
        <Link className="font-semibold text-indigo-600 hover:underline" to="/">
          Browse concerts
        </Link>
      </ErrorState>
    );
  }
  return (
    <TicketSelection
      event={event.data}
      availability={availability.data}
      availabilityFailed={availability.isLoadingError}
      onRetryAvailability={() => void availability.refetch()}
    />
  );
}

interface TicketSelectionProps {
  event: EventDetail;
  /** Undefined until the first availability response arrives. */
  availability: EventAvailability | undefined;
  /** True when no ticket counts could be loaded at all. */
  availabilityFailed: boolean;
  onRetryAvailability: () => void;
}

function TicketSelection({
  event,
  availability,
  availabilityFailed,
  onRetryAvailability,
}: TicketSelectionProps) {
  const navigate = useNavigate();
  const reserve = useReserveTickets();
  const idempotencyKey = useIdempotencyKey();
  const [selected, setSelected] = useState<Quantities>({});

  const available = useMemo(
    () => new Map(availability?.tiers.map((tier) => [tier.tierId, tier.availableQuantity])),
    [availability],
  );
  // Stock can shrink while the buyer chooses, so the cart is always shown fitted
  // to the latest counts. The server still has the final say when they reserve.
  const quantities = fitToAvailability(selected, available, event.maxTicketsPerTier);
  const selectionWasReduced = Object.entries(selected).some(
    ([tierId, quantity]) => (quantities[tierId] ?? 0) < quantity,
  );
  const lines = cartLines(event.tiers, quantities);

  const reserveTickets = () => {
    reserve.mutate(
      {
        eventId: event.id,
        items: lines.map(({ tierId, quantity }) => ({ tierId, quantity })),
        idempotencyKey: idempotencyKey.keyFor(cartFingerprint(event.id, lines)),
      },
      {
        onSuccess: (booking) => {
          idempotencyKey.reset();
          void navigate(`/bookings/${booking.id}`);
        },
      },
    );
  };

  const reserveError = reserve.isError ? describeReserveError(reserve.error) : undefined;

  return (
    <div>
      <header className="mb-8">
        <Link className="text-sm font-medium text-indigo-600 hover:underline" to="/">
          ← All concerts
        </Link>
        <h1 className="mt-3 text-3xl font-bold tracking-tight text-slate-900">{event.name}</h1>
        <p className="mt-2 text-slate-600">
          {event.venue} · <time dateTime={event.startsAt}>{formatEventDate(event.startsAt)}</time>
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label="Tickets" className="space-y-4">
          {availabilityFailed && (
            <Alert tone="warning" title="We could not check how many tickets are left">
              <p>Tickets can be selected as soon as the counts load. We are still trying.</p>
              <Button variant="secondary" className="mt-2" onClick={onRetryAvailability}>
                Try again
              </Button>
            </Alert>
          )}
          {event.tiers.map((tier) => (
            <TierCard
              key={tier.id}
              tier={tier}
              available={available.get(tier.id)}
              quantity={quantities[tier.id] ?? 0}
              max={maxSelectable(available.get(tier.id) ?? 0, event.maxTicketsPerTier)}
              onQuantityChange={(quantity) => {
                setSelected(withQuantity(quantities, tier.id, quantity));
              }}
            />
          ))}
          <p className="text-xs text-slate-500">
            Up to {event.maxTicketsPerTier} tickets per tier in one booking.
          </p>
        </section>

        <OrderSummary
          lines={lines}
          totalCents={cartTotalCents(lines)}
          reserving={reserve.isPending}
          onReserve={reserveTickets}
        >
          {selectionWasReduced && (
            <Alert tone="warning" title="We adjusted your order">
              <p>Fewer tickets are available now than you had selected.</p>
            </Alert>
          )}
          {reserveError && (
            <Alert tone="error" title={reserveError.title}>
              {reserveError.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </Alert>
          )}
        </OrderSummary>
      </div>
    </div>
  );
}
