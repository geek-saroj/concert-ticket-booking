import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from 'nestjs-pino';
import { assignRequestId } from './common/http/request-id.js';
import { RequestValidationPipe } from './common/http/request-validation.pipe.js';
import { ENV, type Env } from './config/env.js';
import { httpMetrics } from './infrastructure/metrics/http-metrics.middleware.js';
import { MetricsService } from './infrastructure/metrics/metrics.service.js';

const JSON_BODY_LIMIT = '16kb';
const UNVERSIONED_ROUTES = ['health/live', 'health/ready', 'metrics'];
const EXPOSED_HEADERS = ['Idempotency-Replayed', 'Location', 'Retry-After', 'X-Request-Id'];

// Deadlines for slow or stalled clients. Keep-alive outlives a typical 60 s load-balancer idle timeout.
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS_TIMEOUT_MS = 15_000;
const KEEP_ALIVE_TIMEOUT_MS = 65_000;

/** Everything applied to the HTTP application, shared by `main.ts` and the e2e tests. */
export function configureApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);

  app.useLogger(app.get(Logger));
  app.use(assignRequestId);
  app.use(httpMetrics(app.get(MetricsService)));
  // HSTS and upgrade-insecure-requests belong to whatever terminates TLS (the CDN
  // or load balancer). Sent by a service that is also reached over plain HTTP, as
  // in the local Compose stack, they tell a browser to fetch the API docs' assets
  // over HTTPS, which fails.
  app.useSecurityHeaders({
    strictTransportSecurity: false,
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
  });
  app.enableCors({ origin: env.CORS_ORIGINS, exposedHeaders: EXPOSED_HEADERS });
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.setGlobalPrefix('api', { exclude: UNVERSIONED_ROUTES });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new RequestValidationPipe());
  if (env.API_DOCS_ENABLED) {
    serveApiDocs(app);
  }

  const server = app.getHttpServer();
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
}

/** Interactive OpenAPI docs at /api/docs. Off by default: no guard protects these routes. */
function serveApiDocs(app: NestExpressApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Ticket Booking API')
    .setDescription('Concert catalog, ticket holds and simulated payment.')
    .setVersion('1')
    .build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config));
}
