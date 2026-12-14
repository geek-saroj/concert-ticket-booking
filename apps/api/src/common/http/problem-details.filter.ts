import type { IncomingMessage, ServerResponse } from 'node:http';
import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { pgErrorCode } from '../../infrastructure/database/pg-error.js';
import { logLevelFor, toProblem } from './problem-details.js';

const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Turns every error into an RFC 9457 problem document. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const http = host.switchToHttp();
    const request = http.getRequest<IncomingMessage & { id: string }>();
    const response = http.getResponse<ServerResponse>();
    const problem = toProblem(exception);

    const logLevel = logLevelFor(problem);
    if (logLevel === 'error') {
      this.logger.error(exception);
    } else if (logLevel === 'warn') {
      this.logger.warn(
        { code: problem.body.code, sqlState: pgErrorCode(exception) },
        problem.body.detail,
      );
    }

    for (const [name, value] of Object.entries(problem.headers)) {
      httpAdapter.setHeader(response, name, value);
    }
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_CONTENT_TYPE);
    httpAdapter.reply(
      response,
      {
        ...problem.body,
        instance: pathOf(httpAdapter.getRequestUrl(request) as string),
        requestId: request.id,
      },
      problem.status,
    );
  }
}

function pathOf(url: string): string {
  const queryStart = url.indexOf('?');
  return queryStart === -1 ? url : url.slice(0, queryStart);
}
