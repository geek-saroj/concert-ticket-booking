import { Inject, Injectable, Logger } from '@nestjs/common';
import { CircuitBreaker, CircuitOpenError } from '../../common/resilience/circuit-breaker.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { type CacheClient, REDIS } from './cache-client.js';

const FAILURES_BEFORE_BYPASS = 5;
const BYPASS_DURATION_MS = 10_000;

/**
 * Cache-aside over Redis. The cache is an optimisation, never a dependency:
 * every Redis failure is absorbed here and the caller's loader (PostgreSQL)
 * answers instead.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);
  private readonly breaker = new CircuitBreaker({
    failureThreshold: FAILURES_BEFORE_BYPASS,
    resetAfterMs: BYPASS_DURATION_MS,
  });
  private readonly loadsInFlight = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(REDIS) private readonly redis: CacheClient,
    private readonly metrics: MetricsService,
  ) {}

  async getOrLoad<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const cached = await this.read<T>(key);
    if (cached !== undefined) {
      return cached;
    }
    return this.loadOnce(key, ttlSeconds, load);
  }

  async delete(keys: string[]): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    // Forget loads that started before this invalidation, so their stale result is not cached.
    for (const key of keys) {
      this.loadsInFlight.delete(key);
    }
    await this.attempt(() => this.redis.del(...keys));
  }

  private async read<T>(key: string): Promise<T | undefined> {
    const raw = await this.attempt(() => this.redis.get(key));
    if (typeof raw !== 'string') {
      this.metrics.cacheRequests.inc({ result: raw === null ? 'miss' : 'error' });
      return undefined;
    }
    this.metrics.cacheRequests.inc({ result: 'hit' });
    return JSON.parse(raw) as T;
  }

  /** Concurrent misses on one key share a single load, so an expiring key cannot stampede the database. */
  private loadOnce<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const pending = this.loadsInFlight.get(key) as Promise<T> | undefined;
    if (pending) {
      return pending;
    }
    const loading: Promise<T> = load()
      .then(async (value) => {
        if (this.loadsInFlight.get(key) === loading) {
          await this.attempt(() => this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds));
        }
        return value;
      })
      .finally(() => {
        if (this.loadsInFlight.get(key) === loading) {
          this.loadsInFlight.delete(key);
        }
      });
    this.loadsInFlight.set(key, loading);
    return loading;
  }

  /** Runs one Redis command. A failure is logged and returned as `undefined`, never thrown. */
  private async attempt<T>(command: () => Promise<T>): Promise<T | undefined> {
    try {
      return await this.breaker.execute(command);
    } catch (error) {
      if (!(error instanceof CircuitOpenError)) {
        this.logger.warn({ err: error }, 'Redis command failed; continuing without the cache');
      }
      return undefined;
    }
  }
}
