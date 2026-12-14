import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Redis } from 'ioredis';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { ENV, type Env } from '../../src/config/env.js';
import { REDIS } from '../../src/infrastructure/cache/cache-client.js';
import { DATABASE, type Database } from '../../src/infrastructure/database/database.types.js';
import { type Fixture, resetDatabase, type TierName } from './fixtures.js';
import { testEnv } from './test-env.js';

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
  db: Database;
  /** Empties the database and the cache, then creates the fixture concert with the given stock. */
  reset(stock?: Partial<Record<TierName, number>>): Promise<Fixture>;
  close(): Promise<void>;
}

export interface TestAppOptions {
  env?: Partial<Env>;
  override?: (builder: TestingModuleBuilder) => void;
}

/** Boots the real application module with the same HTTP setup as production. */
export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(testEnv(options.env));
  options.override?.(builder);

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  const db = app.get<Database>(DATABASE);
  const redis = app.get<Redis>(REDIS);

  return {
    app,
    server: app.getHttpServer(),
    db,
    reset: async (stock) => {
      if (redis.status === 'ready') {
        await redis.flushdb();
      }
      return resetDatabase(db, stock);
    },
    close: () => app.close(),
  };
}
