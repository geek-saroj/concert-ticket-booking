import { Inject, Injectable } from '@nestjs/common';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../../infrastructure/database/database.types.js';
import { events, ticketTiers } from '../../infrastructure/database/schema.js';

export type EventRow = typeof events.$inferSelect;
export type TierRow = typeof ticketTiers.$inferSelect;

export interface EventWithLowestPrice {
  id: string;
  name: string;
  venue: string;
  startsAt: Date;
  fromPriceCents: number;
}

@Injectable()
export class CatalogRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  listEvents(): Promise<EventWithLowestPrice[]> {
    return this.db
      .select({
        id: events.id,
        name: events.name,
        venue: events.venue,
        startsAt: events.startsAt,
        fromPriceCents: sql<number>`min(${ticketTiers.priceCents})`.mapWith(Number),
      })
      .from(events)
      .innerJoin(ticketTiers, eq(ticketTiers.eventId, events.id))
      .groupBy(events.id)
      .orderBy(asc(events.startsAt));
  }

  async findEvent(eventId: string): Promise<EventRow | undefined> {
    const [event] = await this.db.select().from(events).where(eq(events.id, eventId));
    return event;
  }

  /** Tiers of a concert, most expensive first. Empty when the concert does not exist. */
  listTiers(eventId: string): Promise<TierRow[]> {
    return this.db
      .select()
      .from(ticketTiers)
      .where(eq(ticketTiers.eventId, eventId))
      .orderBy(desc(ticketTiers.priceCents));
  }
}
