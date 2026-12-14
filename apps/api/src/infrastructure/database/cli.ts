import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { z } from 'zod';
import { loadEnvFile } from '../../config/env.js';
import type { Database } from './database.types.js';
import { runMigrations } from './migrations.js';
import * as schema from './schema.js';
import { resetBookings, seedDatabase } from './seed.js';

// Usage: cli <command...>, for example `cli migrate seed`. Commands run in the order given.

async function withDatabase(
  databaseUrl: string,
  run: (db: Database) => Promise<void>,
): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await run(drizzle(pool, { schema }));
  } finally {
    await pool.end();
  }
}

const COMMANDS: Record<string, (databaseUrl: string) => Promise<void>> = {
  migrate: runMigrations,
  seed: (databaseUrl) => withDatabase(databaseUrl, seedDatabase),
  reset: (databaseUrl) => withDatabase(databaseUrl, resetBookings),
};

loadEnvFile();

const databaseUrl = z.url().safeParse(process.env.DATABASE_URL);
const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !(name in COMMANDS));

if (!databaseUrl.success || requested.length === 0 || unknown.length > 0) {
  console.error(
    `Usage: cli <${Object.keys(COMMANDS).join('|')}>...  (DATABASE_URL must be set to a valid URL)`,
  );
  process.exit(1);
}

for (const name of requested) {
  await COMMANDS[name]?.(databaseUrl.data);
  console.log(`database ${name}: done`);
}
