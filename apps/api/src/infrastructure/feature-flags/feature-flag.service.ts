import { Inject, Injectable, Logger } from '@nestjs/common';
import { type CacheClient, REDIS } from '../cache/cache-client.js';

export type FeatureFlag = 'bookings.reserve';

const DEFAULTS: Record<FeatureFlag, boolean> = {
  'bookings.reserve': true,
};
/** Accepted spellings of "off". Anything else, including an unset flag's default, is on. */
const OFF_VALUES = new Set(['off', 'false', '0']);
const REFRESH_INTERVAL_MS = 5_000;

interface FlagReading {
  enabled: boolean;
  readAt: number;
}

/**
 * Runtime switches that change behaviour without a deploy. A flag is a Redis
 * key, for example `SET flag:bookings.reserve off` pauses new bookings on every
 * instance within a few seconds while the catalog stays up.
 */
@Injectable()
export class FeatureFlagService {
  private readonly logger = new Logger(FeatureFlagService.name);
  private readonly readings = new Map<FeatureFlag, FlagReading>();

  constructor(@Inject(REDIS) private readonly redis: CacheClient) {}

  async isEnabled(flag: FeatureFlag): Promise<boolean> {
    const reading = this.readings.get(flag);
    if (reading && Date.now() - reading.readAt < REFRESH_INTERVAL_MS) {
      return reading.enabled;
    }
    const enabled = await this.read(flag, reading?.enabled ?? DEFAULTS[flag]);
    this.readings.set(flag, { enabled, readAt: Date.now() });
    return enabled;
  }

  private async read(flag: FeatureFlag, fallback: boolean): Promise<boolean> {
    try {
      const value = await this.redis.get(`flag:${flag}`);
      return value === null ? DEFAULTS[flag] : !OFF_VALUES.has(value.trim().toLowerCase());
    } catch (error) {
      // Redis is unreachable: keep the last known value. A cache outage must not stop sales.
      this.logger.warn({ err: error }, `Could not read flag ${flag}; keeping ${String(fallback)}`);
      return fallback;
    }
  }
}
