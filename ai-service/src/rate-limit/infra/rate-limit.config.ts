import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../shared/config/env.schema';

export interface RateLimitConfig {
  maxRequests: number;
  windowSeconds: number;
}

// Both values are validated (and defaulted) by the env schema at startup
export const readRateLimitConfig = (
  config: ConfigService<Env, true>,
): RateLimitConfig => ({
  maxRequests: config.get('AI_RATE_LIMIT_MAX_REQUESTS', { infer: true }),
  windowSeconds: config.get('AI_RATE_LIMIT_WINDOW_SECONDS', { infer: true }),
});
