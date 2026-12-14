import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';

export interface RateLimitConfig {
  maxRequests: number;
  windowSeconds: number;
}

const DEFAULTS: RateLimitConfig = { maxRequests: 30, windowSeconds: 3600 };
const positiveInt = z.coerce.number().int().positive();

// Fail fast: configuração inválida impede o serviço de subir, com mensagem clara
const read = (config: ConfigService, name: string, fallback: number) => {
  const raw = config.get<string>(name);
  const parsed = positiveInt.safeParse(raw ?? fallback);
  if (!parsed.success) {
    throw new Error(`Invalid ${name} "${raw}": expected a positive integer`);
  }
  return parsed.data;
};

export const readRateLimitConfig = (
  config: ConfigService,
): RateLimitConfig => ({
  maxRequests: read(config, 'AI_RATE_LIMIT_MAX_REQUESTS', DEFAULTS.maxRequests),
  windowSeconds: read(
    config,
    'AI_RATE_LIMIT_WINDOW_SECONDS',
    DEFAULTS.windowSeconds,
  ),
});
