import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { ValidationFailedError } from '../errors/domain-error.js';

const HEADER = 'idempotency-key';
// 1 to 255 visible ASCII characters. Clients are expected to send a UUID.
const idempotencyKeySchema = z.string().regex(/^[\x21-\x7e]{1,255}$/);

/** The validated `Idempotency-Key` request header. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const header = context.switchToHttp().getRequest<Request>().headers[HEADER];
    const key = idempotencyKeySchema.safeParse(header);
    if (!key.success) {
      throw new ValidationFailedError([
        {
          path: `headers.${HEADER}`,
          message:
            'Send an Idempotency-Key header (1 to 255 visible ASCII characters), unique per booking attempt.',
        },
      ]);
    }
    return key.data;
  },
);
