import type { Request, RequestHandler } from 'express';
import type { MetricsService } from './metrics.service.js';

/** Times every request, including ones rejected before they reach a controller. */
export function httpMetrics(metrics: MetricsService): RequestHandler {
  return (request, response, next) => {
    const stopTimer = metrics.httpRequestDuration.startTimer();
    response.once('finish', () => {
      stopTimer({
        method: request.method,
        route: routeTemplate(request),
        status: String(response.statusCode),
      });
    });
    next();
  };
}

/** The route pattern, never the raw path: ids in a label would create unbounded series. */
function routeTemplate(request: Request): string {
  const path = (request.route as { path?: unknown } | undefined)?.path;
  // NestJS answers unknown URLs through a catch-all wildcard route.
  return typeof path === 'string' && !path.includes('*') ? path : 'unmatched';
}
