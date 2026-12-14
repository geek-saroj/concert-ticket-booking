import { existsSync } from 'node:fs';
import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().nonnegative();
const commaSeparatedList = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: commaSeparatedList.default(['http://localhost:5173']),
  API_DOCS_ENABLED: z.stringbool().default(false),
  TRUST_PROXY_HOPS: nonNegativeInt.default(0),

  DATABASE_URL: z.url(),
  DB_POOL_MAX: positiveInt.default(10),
  DB_CONNECTION_TIMEOUT_MS: positiveInt.default(3000),
  DB_STATEMENT_TIMEOUT_MS: positiveInt.default(5000),
  DB_LOCK_TIMEOUT_MS: positiveInt.default(3000),
  DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: positiveInt.default(10_000),

  REDIS_URL: z.url(),
  REDIS_COMMAND_TIMEOUT_MS: positiveInt.default(150),
  CATALOG_CACHE_TTL_SECONDS: positiveInt.default(60),
  AVAILABILITY_CACHE_TTL_SECONDS: positiveInt.default(5),

  HOLD_TTL_SECONDS: positiveInt.default(300),
  /** 0 turns the in-process hold sweeper off, as the tests do. */
  HOLD_SWEEP_INTERVAL_MS: nonNegativeInt.default(5000),
  MAX_TICKETS_PER_TIER: positiveInt.default(8),
  PAYMENT_TIMEOUT_MS: positiveInt.default(3000),

  RATE_LIMIT_WINDOW_SECONDS: positiveInt.default(60),
  RATE_LIMIT_MAX_REQUESTS: positiveInt.default(300),
  BOOKING_RATE_LIMIT_MAX_REQUESTS: positiveInt.default(30),
});

export type Env = z.infer<typeof envSchema>;

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Loads the first .env file found. Variables already set in the environment win. */
export function loadEnvFile(candidates: string[] = ['.env', '../../.env']): void {
  const file = candidates.find((candidate) => existsSync(candidate));
  if (file) {
    process.loadEnvFile(file);
  }
}
