import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Registry } from 'prom-client';
import { Public } from '../../shared/auth/public.decorator';
import { METRICS_REGISTRY } from '../infra/metrics-registry';

@Controller('metrics')
export class MetricsController {
  constructor(@Inject(METRICS_REGISTRY) private readonly registry: Registry) {}

  // Public: Prometheus scrapes it without a user. It exposes no user data
  @Public()
  @Get()
  async metrics(@Res() res: Response): Promise<void> {
    res.set('Content-Type', this.registry.contentType);
    res.end(await this.registry.metrics());
  }
}
