import { ConfigService } from '@nestjs/config';
import { readRateLimitConfig } from './rate-limit.config';

const config = (env: Record<string, string>) => new ConfigService(env);

describe('readRateLimitConfig', () => {
  it('defaults to 30 requests per hour', () => {
    expect(readRateLimitConfig(config({}))).toEqual({
      maxRequests: 30,
      windowSeconds: 3600,
    });
  });

  it('reads the configured values', () => {
    expect(
      readRateLimitConfig(
        config({
          AI_RATE_LIMIT_MAX_REQUESTS: '5',
          AI_RATE_LIMIT_WINDOW_SECONDS: '60',
        }),
      ),
    ).toEqual({ maxRequests: 5, windowSeconds: 60 });
  });

  it.each([
    ['AI_RATE_LIMIT_MAX_REQUESTS', '0'],
    ['AI_RATE_LIMIT_MAX_REQUESTS', 'abc'],
    ['AI_RATE_LIMIT_WINDOW_SECONDS', '-1'],
    ['AI_RATE_LIMIT_WINDOW_SECONDS', '1.5'],
  ])('refuses to start with %s "%s"', (name, value) => {
    expect(() => readRateLimitConfig(config({ [name]: value }))).toThrow(
      new RegExp(`Invalid ${name}`),
    );
  });
});
