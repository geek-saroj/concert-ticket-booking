import { useQuery } from '@tanstack/react-query';
import { getAvailability, getEvent, listEvents } from '../../api/catalog.ts';

const CATALOG_STALE_MS = 60_000;
const AVAILABILITY_POLL_MS = 5_000;

export const catalogKeys = {
  events: ['events'] as const,
  event: (eventId: string) => ['events', eventId] as const,
  availability: (eventId: string) => ['events', eventId, 'availability'] as const,
};

export function useEvents() {
  return useQuery({
    queryKey: catalogKeys.events,
    queryFn: ({ signal }) => listEvents(signal),
    staleTime: CATALOG_STALE_MS,
  });
}

export function useEvent(eventId: string) {
  return useQuery({
    queryKey: catalogKeys.event(eventId),
    queryFn: ({ signal }) => getEvent(eventId, signal),
    staleTime: CATALOG_STALE_MS,
  });
}

/** Polled while the page is visible, so the counts follow other buyers. The server has the final say. */
export function useAvailability(eventId: string) {
  return useQuery({
    queryKey: catalogKeys.availability(eventId),
    queryFn: ({ signal }) => getAvailability(eventId, signal),
    refetchInterval: AVAILABILITY_POLL_MS,
  });
}
