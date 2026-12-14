import { LoggerModule } from 'nestjs-pino';
import { ENV, type Env } from '../../config/env.js';

const OPERATIONAL_PATHS = ['/health/', '/metrics'];

/** Structured JSON logs. Every request log line carries the request id returned in X-Request-Id. */
export const AppLoggerModule = LoggerModule.forRootAsync({
  inject: [ENV],
  useFactory: (env: Env) => ({
    pinoHttp: {
      level: env.LOG_LEVEL,
      // The id was assigned by `assignRequestId`, the first middleware.
      genReqId: (request) => request.id,
      // Log what identifies a request, not its headers or body: no credentials or personal data in logs.
      serializers: {
        req: (request: { id: string; method: string; url: string }) => ({
          id: request.id,
          method: request.method,
          url: request.url,
        }),
        res: (response: { statusCode: number }) => ({ statusCode: response.statusCode }),
      },
      autoLogging: {
        ignore: (request) => OPERATIONAL_PATHS.some((path) => request.url?.startsWith(path)),
      },
      transport:
        env.NODE_ENV === 'development'
          ? { target: 'pino-pretty', options: { singleLine: true } }
          : undefined,
    },
  }),
});
