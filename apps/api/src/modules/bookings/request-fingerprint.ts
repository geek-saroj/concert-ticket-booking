import { createHash } from 'node:crypto';
import type { TicketLine } from '../catalog/ticket-inventory.js';

/**
 * A stable hash of what a reservation request asks for. Stored with the
 * idempotency key, so a key replayed with a different order can be told apart
 * from a genuine retry. The order of the items does not matter.
 */
export function requestFingerprint(eventId: string, items: TicketLine[]): string {
  const lines = items
    .map(({ tierId, quantity }) => `${tierId}:${quantity}`)
    .sort()
    .join(',');
  return createHash('sha256').update(`${eventId}|${lines}`).digest('hex');
}
