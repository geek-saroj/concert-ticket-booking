import { DomainError } from '../../common/errors/domain-error.js';

export class EventNotFoundError extends DomainError {
  readonly code = 'EVENT_NOT_FOUND';

  constructor(eventId: string) {
    super(`Concert ${eventId} does not exist.`);
  }
}

export class TierNotFoundError extends DomainError {
  readonly code = 'TIER_NOT_FOUND';

  constructor(eventId: string, tierIds: string[]) {
    super('One or more ticket tiers do not belong to this concert.', { eventId, tierIds });
  }
}

export interface StockShortage {
  tierId: string;
  tierName: string;
  requested: number;
  available: number;
}

export class InsufficientInventoryError extends DomainError {
  readonly code = 'INSUFFICIENT_INVENTORY';

  constructor(shortages: StockShortage[]) {
    super('Not enough tickets are available.', { shortages });
  }
}
