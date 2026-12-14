import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { isRetryable } from './api/client.ts';
import { AppShell } from './components/AppShell.tsx';
import { CheckoutPage } from './features/bookings/CheckoutPage.tsx';
import { MyBookingsPage } from './features/bookings/MyBookingsPage.tsx';
import { EventListPage } from './features/catalog/EventListPage.tsx';
import { EventPage } from './features/catalog/EventPage.tsx';
import { SessionProvider } from './features/session/SessionProvider.tsx';

const MAX_RETRIES = 2;

/**
 * Only transient failures are retried (no answer, or the server asked us to).
 * Retrying writes is safe: a reservation carries an idempotency key, and
 * payment and cancellation are idempotent on the server.
 */
const retryTransientFailures = (failureCount: number, error: unknown): boolean =>
  failureCount < MAX_RETRIES && isRetryable(error);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: retryTransientFailures },
    mutations: { retry: retryTransientFailures },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<AppShell />}>
              <Route index element={<EventListPage />} />
              <Route path="events/:eventId" element={<EventPage />} />
              <Route path="bookings" element={<MyBookingsPage />} />
              <Route path="bookings/:bookingId" element={<CheckoutPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </SessionProvider>
    </QueryClientProvider>
  );
}

function NotFoundPage() {
  return (
    <div className="py-24 text-center">
      <p className="text-lg font-semibold text-slate-900">This page does not exist.</p>
      <Link className="mt-4 inline-block font-semibold text-indigo-600 hover:underline" to="/">
        Browse concerts
      </Link>
    </div>
  );
}
