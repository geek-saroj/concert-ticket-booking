import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { ENV, type Env } from '../../config/env.js';
import { DATABASE, PG_POOL } from './database.types.js';
import * as schema from './schema.js';

const IDLE_CONNECTION_TIMEOUT_MS = 30_000;
const CLIENT_DEADLINE_MARGIN_MS = 1_000;
const logger = new Logger('Database');

function createPool(env: Env): Pool {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: IDLE_CONNECTION_TIMEOUT_MS,
    application_name: 'ticket-booking-api',
    keepAlive: true,
    // Every wait has a deadline: getting a connection, a statement, a row lock, an idle transaction.
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    statement_timeout: env.DB_STATEMENT_TIMEOUT_MS,
    lock_timeout: env.DB_LOCK_TIMEOUT_MS,
    idle_in_transaction_session_timeout: env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    // The timeouts above are enforced by PostgreSQL. This one is enforced here, for a
    // connection that stops answering altogether.
    query_timeout: env.DB_STATEMENT_TIMEOUT_MS + CLIENT_DEADLINE_MARGIN_MS,
  });

  // node-postgres reports a dropped connection (server restart, failover, network
  // loss) as an 'error' event on the client, and an 'error' event with no listener
  // crashes the process. The pool only listens while a client is idle, so every
  // client also gets a listener of its own for the time it is checked out, which
  // is the whole of each transaction. The query in flight still rejects, and the
  // request is answered with a retryable 503.
  pool.on('connect', (client) => {
    client.on('error', (error) => {
      logger.warn({ err: error }, 'PostgreSQL connection lost');
    });
  });
  // The pool re-emits the failure of an idle client. It is logged above; this
  // listener only keeps that event from being fatal.
  pool.on('error', () => undefined);
  return pool;
}

@Injectable()
class PoolShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    { provide: PG_POOL, inject: [ENV], useFactory: createPool },
    { provide: DATABASE, inject: [PG_POOL], useFactory: (pool: Pool) => drizzle(pool, { schema }) },
    PoolShutdown,
  ],
  exports: [DATABASE, PG_POOL],
})
export class DatabaseModule {}
