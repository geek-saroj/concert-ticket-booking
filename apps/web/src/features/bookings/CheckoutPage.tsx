import { type ReactNode, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Booking, BookingStatus, PaymentToken } from '../../api/types.ts';
import { Alert } from '../../components/ui/Alert.tsx';
import { Button } from '../../components/ui/Button.tsx';
import { Card } from '../../components/ui/Card.tsx';
import { ErrorState, LoadingState } from '../../components/ui/PageState.tsx';
import { formatCountdown, formatMoney } from '../../lib/format.ts';
import { useEvent } from '../catalog/queries.ts';
import { BookingStatusBadge } from './BookingStatusBadge.tsx';
import { BookingSummary } from './BookingSummary.tsx';
import { describeBookingActionError } from './payment-error.ts';
import { PaymentSimulator } from './PaymentSimulator.tsx';
import { useBooking, useCancelBooking, usePayForBooking } from './queries.ts';
import { useRemainingTime } from './useRemainingTime.ts';

const linkClass = 'font-semibold text-indigo-600 hover:underline';

export function CheckoutPage() {
  const { bookingId = '' } = useParams();
  const booking = useBooking(bookingId);

  if (booking.isPending) {
    return <LoadingState label="Loading your booking…" />;
  }
  if (booking.isError) {
    return (
      <ErrorState
        error={booking.error}
        notFoundMessage="This booking could not be found."
        onRetry={() => void booking.refetch()}
      >
        <Link className={linkClass} to="/bookings">
          My bookings
        </Link>
      </ErrorState>
    );
  }
  return (
    <BookingDetails
      booking={booking.data}
      receivedAt={booking.dataUpdatedAt}
      reload={booking.refetch}
    />
  );
}

interface BookingDetailsProps {
  booking: Booking;
  /** When this copy of the booking arrived from the server, on the visitor's clock. */
  receivedAt: number;
  reload: () => Promise<unknown>;
}

function BookingDetails({ booking, receivedAt, reload }: BookingDetailsProps) {
  const event = useEvent(booking.eventId);
  const remainingMs = useRemainingTime(booking.holdRemainingMs, receivedAt);
  // Only the server decides that a hold has lapsed. When the countdown ends the
  // page asks it again; until it says otherwise, the booking can still be paid.
  const countdownOver = booking.status === 'PENDING' && remainingMs === 0;

  useEffect(() => {
    if (countdownOver) {
      void reload();
    }
  }, [countdownOver, reload]);

  return (
    <div className="mx-auto max-w-xl">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          {HEADINGS[booking.status]}
        </h1>
        <BookingStatusBadge status={booking.status} />
      </div>
      {event.data && <p className="mt-2 text-slate-600">{event.data.name}</p>}

      <Card className="mt-6">
        {booking.status === 'PENDING' ? (
          <PendingHold booking={booking} remainingMs={remainingMs} />
        ) : (
          <Outcome booking={booking} status={booking.status} />
        )}
      </Card>
    </div>
  );
}

const HEADINGS: Record<BookingStatus, string> = {
  PENDING: 'Complete your booking',
  CONFIRMED: 'Booking confirmed',
  PAYMENT_FAILED: 'Payment declined',
  CANCELLED: 'Reservation cancelled',
  EXPIRED: 'Your hold expired',
};

function PendingHold({ booking, remainingMs }: { booking: Booking; remainingMs: number }) {
  const [paymentToken, setPaymentToken] = useState<PaymentToken>('tok_approve');
  const pay = usePayForBooking(booking);
  const cancel = useCancelBooking(booking);
  const working = pay.isPending || cancel.isPending;
  const failure = pay.error ?? cancel.error;
  const failureSummary = failure ? describeBookingActionError(failure) : undefined;

  return (
    <div className="space-y-5">
      <p className="rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
        Your tickets are held for{' '}
        <strong role="timer" className="text-base tabular-nums">
          {formatCountdown(remainingMs)}
        </strong>
        . Pay before the time runs out to keep them.
      </p>

      <BookingSummary booking={booking} />

      <PaymentSimulator value={paymentToken} onChange={setPaymentToken} disabled={working} />

      {failureSummary && (
        <Alert tone="error" title={failureSummary.title}>
          {failureSummary.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </Alert>
      )}

      <div className="flex flex-col gap-3 sm:flex-row-reverse">
        <Button
          className="flex-1"
          busy={pay.isPending}
          disabled={working}
          onClick={() => {
            cancel.reset();
            pay.mutate(paymentToken);
          }}
        >
          Pay {formatMoney(booking.totalCents)}
        </Button>
        <Button
          variant="secondary"
          busy={cancel.isPending}
          disabled={working}
          onClick={() => {
            pay.reset();
            cancel.mutate();
          }}
        >
          Cancel reservation
        </Button>
      </div>
    </div>
  );
}

function Outcome({
  booking,
  status,
}: {
  booking: Booking;
  status: Exclude<BookingStatus, 'PENDING'>;
}) {
  const chooseAgain = (
    <Link className={linkClass} to={`/events/${booking.eventId}`}>
      Choose tickets again
    </Link>
  );

  switch (status) {
    case 'CONFIRMED':
      return (
        <OutcomeLayout
          booking={booking}
          message={
            <Alert tone="success" title="You're going! Your tickets are booked.">
              <p>
                Payment reference: <span className="font-mono">{booking.paymentReference}</span>
              </p>
            </Alert>
          }
        >
          <Link className={linkClass} to="/bookings">
            View my bookings
          </Link>
        </OutcomeLayout>
      );
    case 'PAYMENT_FAILED':
      return (
        <OutcomeLayout
          booking={booking}
          message={
            <Alert tone="error" title="The payment did not go through">
              <p>Your tickets have been released and no money was taken.</p>
            </Alert>
          }
        >
          {chooseAgain}
        </OutcomeLayout>
      );
    case 'EXPIRED':
      return (
        <OutcomeLayout
          booking={booking}
          message={
            <Alert tone="warning" title="The time to pay ran out">
              <p>The tickets went back on sale. You can start a new booking.</p>
            </Alert>
          }
        >
          {chooseAgain}
        </OutcomeLayout>
      );
    case 'CANCELLED':
      return (
        <OutcomeLayout
          booking={booking}
          message={
            <Alert tone="info" title="You cancelled this reservation">
              <p>The tickets went back on sale.</p>
            </Alert>
          }
        >
          {chooseAgain}
        </OutcomeLayout>
      );
  }
}

interface OutcomeLayoutProps {
  booking: Booking;
  message: ReactNode;
  children: ReactNode;
}

function OutcomeLayout({ booking, message, children }: OutcomeLayoutProps) {
  return (
    <div className="space-y-5">
      {message}
      <BookingSummary booking={booking} />
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {children}
        <Link className={linkClass} to="/">
          Browse concerts
        </Link>
      </div>
    </div>
  );
}
