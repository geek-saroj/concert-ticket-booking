import type { CacheClient } from '../../src/infrastructure/cache/cache-client.js';

/** In-memory stand-in for Redis, used by unit tests. It can be told to fail. */
export class FakeCacheClient implements CacheClient {
  readonly values = new Map<string, string>();
  readonly ttlSeconds = new Map<string, number>();
  failing = false;
  commandCount = 0;

  get(key: string): Promise<string | null> {
    return this.run(() => this.values.get(key) ?? null);
  }

  set(key: string, value: string, _mode: 'EX', ttlSeconds: number): Promise<unknown> {
    return this.run(() => {
      this.values.set(key, value);
      this.ttlSeconds.set(key, ttlSeconds);
    });
  }

  del(...keys: string[]): Promise<number> {
    return this.run(() => keys.filter((key) => this.values.delete(key)).length);
  }

  ping(): Promise<string> {
    return this.run(() => 'PONG');
  }

  private run<T>(command: () => T): Promise<T> {
    this.commandCount += 1;
    return this.failing
      ? Promise.reject(new Error('Connection is closed.'))
      : Promise.resolve(command());
  }
}
