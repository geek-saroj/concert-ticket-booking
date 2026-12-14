import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { UnauthenticatedError } from '../errors/domain-error.js';
import { uuidSchema } from './uuid.schema.js';

const USER_ID_HEADER = 'x-user-id';

interface IdentifiedRequest extends Request {
  userId?: string;
}

/**
 * Stand-in for authentication, as the assignment allows: callers name themselves
 * with an X-User-Id header. A real deployment would verify a session or token
 * here and take the user id from it; nothing downstream would change.
 */
@Injectable()
export class MockUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<IdentifiedRequest>();
    const userId = uuidSchema.safeParse(request.headers[USER_ID_HEADER]);
    if (!userId.success) {
      throw new UnauthenticatedError();
    }
    request.userId = userId.data;
    return true;
  }
}

/** The id of the user identified by `MockUserGuard`. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const { userId } = context.switchToHttp().getRequest<IdentifiedRequest>();
    if (userId === undefined) {
      throw new UnauthenticatedError();
    }
    return userId;
  },
);
