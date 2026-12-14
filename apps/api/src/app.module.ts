import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ProblemDetailsFilter } from './common/http/problem-details.filter.js';
import { RateLimitModule } from './common/http/rate-limit.module.js';
import { AppConfigModule } from './config/config.module.js';
import { CacheModule } from './infrastructure/cache/cache.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { FeatureFlagsModule } from './infrastructure/feature-flags/feature-flags.module.js';
import { AppLoggerModule } from './infrastructure/logging/logger.module.js';
import { MetricsModule } from './infrastructure/metrics/metrics.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule,
    RateLimitModule,
    MetricsModule,
    DatabaseModule,
    CacheModule,
    FeatureFlagsModule,
    HealthModule,
    CatalogModule,
    BookingsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
