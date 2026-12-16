import { testConfig } from '../../shared/config/testing/test-config';
import { readRateLimitConfig } from './rate-limit.config';

const config = testConfig;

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
});
