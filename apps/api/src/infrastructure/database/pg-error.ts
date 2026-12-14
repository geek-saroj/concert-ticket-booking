/**
 * SQLSTATE codes that mean "try again". Either the statement was not applied, or
 * the connection was lost before its outcome was known. Both are safe to retry,
 * because a reservation carries an idempotency key.
 */
const TRANSIENT_SQL_STATES = new Set([
  '55P03', // lock_not_available: lock_timeout expired while waiting for a row lock
  '57014', // query_canceled: statement_timeout expired
  '40P01', // deadlock_detected
  '40001', // serialization_failure
  '57P01', // admin_shutdown: the server is closing this connection (restart, failover)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now: the server is starting up
]);

/** SQLSTATE class 08: connection exceptions. */
const CONNECTION_EXCEPTION_CLASS = '08';
const SQL_STATE_LENGTH = 5;

/**
 * Errors Node.js reports when the database went away or cannot be reached. The
 * last two are name-resolution failures: during a failover, or when a container
 * is stopped, the database's host name stops resolving for a while.
 */
const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

/** Failures that node-postgres reports with a message and no code. */
const TRANSIENT_MESSAGES = [
  'timeout exceeded when trying to connect', // no pooled connection became free in time
  'Connection terminated', // the connection dropped
  'Query read timeout', // the client-side deadline (query_timeout) expired
];

const MAX_CAUSE_DEPTH = 5;

/** Walks the `cause` chain, because Drizzle wraps driver errors. */
function* errorChain(error: unknown): Generator<Error> {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
    yield current;
    current = current.cause;
  }
}

function codeOf(error: Error): string | undefined {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function isSqlState(code: string): boolean {
  return code.length === SQL_STATE_LENGTH;
}

/** The SQLSTATE of a PostgreSQL error, wherever it sits in the cause chain. */
export function pgErrorCode(error: unknown): string | undefined {
  for (const link of errorChain(error)) {
    const code = codeOf(link);
    if (code !== undefined && isSqlState(code)) {
      return code;
    }
  }
  return undefined;
}

function isTransient(error: Error): boolean {
  const code = codeOf(error);
  if (code !== undefined) {
    if (TRANSIENT_NETWORK_CODES.has(code) || TRANSIENT_SQL_STATES.has(code)) {
      return true;
    }
    if (isSqlState(code) && code.startsWith(CONNECTION_EXCEPTION_CLASS)) {
      return true;
    }
  }
  return TRANSIENT_MESSAGES.some((message) => error.message.includes(message));
}

export function isTransientPgError(error: unknown): boolean {
  for (const link of errorChain(error)) {
    if (isTransient(link)) {
      return true;
    }
  }
  return false;
}
