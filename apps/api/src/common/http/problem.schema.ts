import { z } from 'zod';

/** Shape of every error response (RFC 9457). Used for the OpenAPI document. */
export const problemSchema = z.object({
  type: z.literal('about:blank'),
  title: z.string(),
  status: z.int(),
  code: z
    .string()
    .describe('Stable machine-readable error code, for example INSUFFICIENT_INVENTORY'),
  detail: z.string(),
  instance: z.string().describe('Path of the request that failed'),
  requestId: z.string().describe('Also returned in the X-Request-Id header'),
  errors: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional()
    .describe('Field errors, present when code is VALIDATION_FAILED'),
  details: z.record(z.string(), z.unknown()).optional(),
});
