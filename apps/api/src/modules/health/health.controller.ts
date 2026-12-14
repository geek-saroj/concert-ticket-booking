import { Controller, Get, HttpStatus, Inject, Logger, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { type CacheClient, REDIS } from '../../infrastructure/cache/cache-client.js';
import { DATABASE, type Database } from '../../infrastructure/database/database.types.js';

interface ReadinessReport {
  status: 'ok' | 'unavailable';
  checks: { database: 'up' | 'down'; cache: 'up' | 'degraded' };
}

@ApiExcludeController()
@SkipThrottle()
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(REDIS) private readonly redis: CacheClient,
  ) {}

  /** Liveness: the process is up. Deliberately checks no dependency. */
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /**
   * Readiness: can this instance serve traffic? Only PostgreSQL decides that.
   * Redis is a cache; taking instances out of rotation because the cache is
   * down would turn a slowdown into an outage.
   */
  @Get('ready')
  async ready(@Res({ passthrough: true }) response: Response): Promise<ReadinessReport> {
    const [databaseUp, cacheUp] = await Promise.all([this.isDatabaseUp(), this.isCacheUp()]);
    if (!databaseUp) {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return {
      status: databaseUp ? 'ok' : 'unavailable',
      checks: { database: databaseUp ? 'up' : 'down', cache: cacheUp ? 'up' : 'degraded' },
    };
  }

  private async isCacheUp(): Promise<boolean> {
    try {
      await this.redis.ping();
      return true;
    } catch {
      return false;
    }
  }

  private async isDatabaseUp(): Promise<boolean> {
    try {
      await this.db.execute(sql`SELECT 1`);
      return true;
    } catch (error) {
      this.logger.warn({ err: error }, 'Readiness check failed: PostgreSQL is unreachable');
      return false;
    }
  }
}
