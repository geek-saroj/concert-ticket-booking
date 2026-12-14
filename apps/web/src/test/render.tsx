import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { SessionProvider } from '../features/session/SessionProvider.tsx';

function CurrentLocation() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

interface RenderPageOptions {
  /** The URL the app starts at. */
  route: string;
  /** The route pattern the page is mounted on. */
  path: string;
}

/**
 * Renders a page with the providers it needs and no automatic retries. Any
 * other route shows its path, so navigation can be asserted.
 */
export function renderPage(page: ReactElement, { route, path }: RenderPageOptions) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={[route]}>
          <Routes>
            <Route path={path} element={page} />
            <Route path="*" element={<CurrentLocation />} />
          </Routes>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
