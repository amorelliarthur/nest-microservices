import { Global, Module } from '@nestjs/common';
import {
  createMetricsRegistry,
  METRICS_REGISTRY,
} from './infra/metrics-registry';
import { MetricsController } from './presentation/metrics.controller';

// Global so any module can register its own metrics in the same registry
@Global()
@Module({
  controllers: [MetricsController],
  providers: [{ provide: METRICS_REGISTRY, useFactory: createMetricsRegistry }],
  exports: [METRICS_REGISTRY],
})
export class MetricsModule {}
