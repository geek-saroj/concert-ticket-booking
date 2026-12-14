import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Accept a caller's correlation id only if it is short and log-safe. */
const SAFE_REQUEST_ID = /^[\w.-]{1,128}$/;

export function resolveRequestId(header: string | string[] | undefined): string {
  return typeof header === 'string' && SAFE_REQUEST_ID.test(header) ? header : randomUUID();
}

/**
 * Express middleware, registered first: every request gets its id, and the
 * X-Request-Id response header, before the body parser or anything else can
 * reject it. The logger and the error filter read it from `request.id`.
 */
export function assignRequestId(
  request: IncomingMessage & { id?: unknown },
  response: ServerResponse,
  next: () => void,
): void {
  const id = resolveRequestId(request.headers['x-request-id']);
  request.id = id;
  response.setHeader('X-Request-Id', id);
  next();
}
