import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { BookingHolds } from './booking-holds.js';
import { IdempotencyRepository } from './idempotency.repository.js';

const EXPIRY_BATCH_SIZE = 100;
const IDEMPOTENCY_KEY_RETENTION_HOURS = 24;
const PURGE_INTERVAL_MS = 60 * 60 * 1_000;

/**
 * Background housekeeping, off the request path: releases holds whose time has
 * run out and deletes old idempotency keys. It runs in every API instance;
 * `BookingHolds.expireOverdue` is safe to run concurrently.
 */
@Injectable()
export class HoldExpiryJob implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(HoldExpiryJob.name);
  private timer: NodeJS.Timeout | undefined;
  private sweepInFlight: Promise<void> | undefined;
  private lastPurgeAt = 0;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly holds: BookingHolds,
    private readonly idempotency: IdempotencyRepository,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.env.HOLD_SWEEP_INTERVAL_MS;
    if (intervalMs > 0) {
      this.timer = setInterval(() => {
        this.sweepInFlight ??= this.sweep().finally(() => {
          this.sweepInFlight = undefined;
        });
      }, intervalMs);
    }
  }

  /** Stops the timer and lets a sweep in progress finish before connections are closed. */
  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.sweepInFlight;
  }

  expireOverdueHolds(batchSize = EXPIRY_BATCH_SIZE): Promise<number> {
    return this.holds.expireOverdue(batchSize);
  }

  purgeOldIdempotencyKeys(): Promise<number> {
    return this.idempotency.purgeOlderThan(IDEMPOTENCY_KEY_RETENTION_HOURS);
  }

  /** One timer tick. It never throws: whatever fails is retried on the next tick. */
  private async sweep(): Promise<void> {
    try {
      let expired: number;
      do {
        expired = await this.expireOverdueHolds();
        if (expired > 0) {
          this.logger.log({ expired }, 'Released expired holds');
        }
      } while (expired === EXPIRY_BATCH_SIZE);

      if (Date.now() - this.lastPurgeAt >= PURGE_INTERVAL_MS) {
        this.lastPurgeAt = Date.now();
        await this.purgeOldIdempotencyKeys();
      }
    } catch (error) {
      this.logger.error({ err: error }, 'Hold sweep failed; it runs again on the next tick');
    }
  }
}
