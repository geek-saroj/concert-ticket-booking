import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

/** The handle Drizzle passes to a `db.transaction()` callback. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either the pool or an open transaction: repositories accept both. */
export type DbExecutor = Database | Transaction;

/** Injection tokens. */
export const DATABASE = Symbol('DATABASE');
export const PG_POOL = Symbol('PG_POOL');

/**
 * The booking transactions rely on READ COMMITTED: after waiting for a row lock
 * a statement sees the row as the other transaction left it. Stated on every
 * transaction so the behaviour does not depend on the server's default.
 */
export const READ_COMMITTED = { isolationLevel: 'read committed' } as const;
