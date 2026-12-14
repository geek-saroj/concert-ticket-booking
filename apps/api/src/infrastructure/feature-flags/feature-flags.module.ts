import { Global, Module } from '@nestjs/common';
import { FeatureFlagService } from './feature-flag.service.js';

@Global()
@Module({
  providers: [FeatureFlagService],
  exports: [FeatureFlagService],
})
export class FeatureFlagsModule {}
