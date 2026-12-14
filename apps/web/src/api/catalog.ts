import { apiRequest } from './client.ts';
import type { EventAvailability, EventDetail, EventSummary } from './types.ts';

export async function listEvents(signal?: AbortSignal): Promise<EventSummary[]> {
  const { events } = await apiRequest<{ events: EventSummary[] }>('/events', { signal });
  return events;
}

export function getEvent(eventId: string, signal?: AbortSignal): Promise<EventDetail> {
  return apiRequest<EventDetail>(`/events/${eventId}`, { signal });
}

export function getAvailability(eventId: string, signal?: AbortSignal): Promise<EventAvailability> {
  return apiRequest<EventAvailability>(`/events/${eventId}/availability`, { signal });
}
