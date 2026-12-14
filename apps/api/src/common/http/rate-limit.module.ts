import type { ExecutionContext } from '@nestjs/common';
import { seconds, ThrottlerModule, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { uuidSchema } from './uuid.schema.js';

function isWrite(context: ExecutionContext): boolean {
  return context.switchToHttp().getRequest<Request>().method !== 'GET';
}

/**
 * Per user when the caller sends a well-formed id, otherwise per client address.
 * Anything else in X-User-Id is ignored, so it cannot be used to dodge the
 * address limit, and one id counts once however it is written.
 */
function clientKey(request: Record<string, unknown>): string {
  const { headers, ip } = request as unknown as Request;
  const userId = uuidSchema.safeParse(headers['x-user-id']);
  return userId.success ? userId.data : (ip ?? 'unknown');
}

/**
 * A backstop against a single abusive client, counted per route. Counters live
 * in this process; in production the first line of defence is the edge (CDN or
 * API gateway), which sees the traffic of every instance.
 */
export const RateLimitModule = ThrottlerModule.forRootAsync({
  inject: [ENV],
  useFactory: (env: Env): ThrottlerModuleOptions => ({
    throttlers: [
      {
        ttl: seconds(env.RATE_LIMIT_WINDOW_SECONDS),
        // Writes (holds, payments, cancellations) get a much smaller budget than reads.
        limit: (context) =>
          isWrite(context) ? env.BOOKING_RATE_LIMIT_MAX_REQUESTS : env.RATE_LIMIT_MAX_REQUESTS,
      },
    ],
    getTracker: clientKey,
  }),
});
