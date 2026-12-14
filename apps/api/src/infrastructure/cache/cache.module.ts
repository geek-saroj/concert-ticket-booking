import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../../config/env.js';
import { REDIS } from './cache-client.js';
import { CacheService } from './cache.service.js';

const CONNECT_TIMEOUT_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 2_000;
const logger = new Logger('Redis');

function createRedis(env: Env): Redis {
  const redis = new Redis(env.REDIS_URL, {
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: env.REDIS_COMMAND_TIMEOUT_MS,
    // While disconnected, fail commands at once instead of queueing them: callers fall back to PostgreSQL.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    // Keep reconnecting in the background so the cache returns on its own.
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
  });

  let connected = false;
  redis.on('ready', () => {
    connected = true;
    logger.log('Redis connected');
  });
  redis.on('close', () => {
    if (connected) {
      connected = false;
      logger.warn('Redis connection lost; serving without the cache until it returns');
    }
  });
  // Without a listener, a connection error is an unhandled 'error' event and crashes the process.
  redis.on('error', (error) => {
    logger.debug(`Redis error: ${error.message}`);
  });
  return redis;
}

/**
 * Resolves when the first connection attempt has succeeded or failed, so the
 * application starts with a live cache connection when Redis is up and is not
 * held back when it is down.
 */
function firstConnectionAttempt(redis: Redis): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      redis.off('ready', finish);
      redis.off('close', finish);
      resolve();
    };
    const timer = setTimeout(finish, CONNECT_TIMEOUT_MS);
    redis.once('ready', finish);
    redis.once('close', finish);
  });
}

async function connectRedis(env: Env): Promise<Redis> {
  const redis = createRedis(env);
  await firstConnectionAttempt(redis);
  return redis;
}

@Injectable()
class RedisShutdown implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}

@Global()
@Module({
  providers: [
    { provide: REDIS, inject: [ENV], useFactory: connectRedis },
    RedisShutdown,
    CacheService,
  ],
  exports: [REDIS, CacheService],
})
export class CacheModule {}
