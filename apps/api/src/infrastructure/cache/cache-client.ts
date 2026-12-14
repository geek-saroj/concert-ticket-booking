/** The few Redis commands this application uses. ioredis satisfies it; unit tests use an in-memory fake. */
export interface CacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  ping(): Promise<string>;
}

/** Injection token for the Redis connection. */
export const REDIS = Symbol('REDIS');
