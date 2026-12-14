import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { inject } from 'vitest';
import type { Database } from '../../src/infrastructure/database/database.types.js';
import * as schema from '../../src/infrastructure/database/schema.js';

export interface TestDatabase {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

/** A connection of the test's own, independent of the application's pool. */
export function connectTestDatabase(): TestDatabase {
  const pool = new pg.Pool({ connectionString: inject('databaseUrl'), max: 5 });
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}
