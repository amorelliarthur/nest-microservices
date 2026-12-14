import type { RateLimiter, RateLimitResult } from '../domain/rate-limiter.port';

// In-memory limiter: counts every hit per user, with no time window
export class FakeRateLimiter implements RateLimiter {
  readonly hits: string[] = [];

  constructor(
    private readonly maxRequests = Number.POSITIVE_INFINITY,
    private readonly retryAfterSeconds = 60,
  ) {}

  hit(userId: string): Promise<RateLimitResult> {
    this.hits.push(userId);
    const count = this.hits.filter((id) => id === userId).length;
    return Promise.resolve({
      allowed: count <= this.maxRequests,
      retryAfterSeconds: this.retryAfterSeconds,
    });
  }
}
