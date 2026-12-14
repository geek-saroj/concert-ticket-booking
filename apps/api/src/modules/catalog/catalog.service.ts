import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { CacheService } from '../../infrastructure/cache/cache.service.js';
import { EventNotFoundError } from './catalog.errors.js';
import { CatalogRepository } from './catalog.repository.js';
import type { EventAvailability, EventDetail, EventSummary } from './catalog.schemas.js';

const EVENTS_KEY = 'catalog:events';
const eventKey = (eventId: string): string => `catalog:event:${eventId}`;
const availabilityKey = (eventId: string): string => `catalog:event:${eventId}:availability`;

/**
 * Read side of the catalog. Everything here is served cache-aside from Redis.
 * Cached availability is for display only: reservations always read stock from
 * PostgreSQL under a row lock and never look at the cache.
 */
@Injectable()
export class CatalogService {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly cache: CacheService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  listEvents(): Promise<EventSummary[]> {
    return this.cache.getOrLoad(EVENTS_KEY, this.env.CATALOG_CACHE_TTL_SECONDS, async () => {
      const rows = await this.repository.listEvents();
      return rows.map((row) => ({ ...row, startsAt: row.startsAt.toISOString() }));
    });
  }

  getEvent(eventId: string): Promise<EventDetail> {
    return this.cache.getOrLoad(eventKey(eventId), this.env.CATALOG_CACHE_TTL_SECONDS, () =>
      this.loadEvent(eventId),
    );
  }

  getAvailability(eventId: string): Promise<EventAvailability> {
    return this.cache.getOrLoad(
      availabilityKey(eventId),
      this.env.AVAILABILITY_CACHE_TTL_SECONDS,
      () => this.loadAvailability(eventId),
    );
  }

  /** Called after any committed change to stock. Best effort: the short TTL bounds staleness if it fails. */
  invalidateAvailability(eventIds: string[]): Promise<void> {
    return this.cache.delete(eventIds.map(availabilityKey));
  }

  private async loadEvent(eventId: string): Promise<EventDetail> {
    const [event, tiers] = await Promise.all([
      this.repository.findEvent(eventId),
      this.repository.listTiers(eventId),
    ]);
    if (!event) {
      throw new EventNotFoundError(eventId);
    }
    return {
      id: event.id,
      name: event.name,
      venue: event.venue,
      startsAt: event.startsAt.toISOString(),
      currency: 'USD',
      maxTicketsPerTier: this.env.MAX_TICKETS_PER_TIER,
      tiers: tiers.map(({ id, name, priceCents, totalQuantity }) => ({
        id,
        name,
        priceCents,
        totalQuantity,
      })),
    };
  }

  private async loadAvailability(eventId: string): Promise<EventAvailability> {
    const tiers = await this.repository.listTiers(eventId);
    if (tiers.length === 0) {
      throw new EventNotFoundError(eventId);
    }
    return {
      eventId,
      asOf: new Date().toISOString(),
      tiers: tiers.map(({ id, availableQuantity }) => ({ tierId: id, availableQuantity })),
    };
  }
}
