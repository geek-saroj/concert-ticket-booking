import { z } from 'zod';
import { uuidSchema } from '../../common/http/uuid.schema.js';

export const eventIdSchema = uuidSchema;

const tierSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  priceCents: z.int().positive(),
  totalQuantity: z.int().nonnegative(),
});

export const eventSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime(),
  fromPriceCents: z.int().positive(),
});

export const eventListSchema = z.object({
  events: z.array(eventSummarySchema),
});

export const eventDetailSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime(),
  currency: z.literal('USD'),
  maxTicketsPerTier: z.int().positive(),
  tiers: z.array(tierSchema),
});

export const eventAvailabilitySchema = z.object({
  eventId: z.uuid(),
  asOf: z.iso.datetime(),
  tiers: z.array(
    z.object({
      tierId: z.uuid(),
      availableQuantity: z.int().nonnegative(),
    }),
  ),
});

export type EventSummary = z.infer<typeof eventSummarySchema>;
export type EventList = z.infer<typeof eventListSchema>;
export type EventDetail = z.infer<typeof eventDetailSchema>;
export type EventAvailability = z.infer<typeof eventAvailabilitySchema>;
