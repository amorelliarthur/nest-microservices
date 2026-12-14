export interface RateLimitResult {
  allowed: boolean;
  // Seconds until the current window ends
  retryAfterSeconds: number;
}

// Counts the requests of one user that reach the LLM. The userId always comes
// from the authenticated request
export interface RateLimiter {
  hit(userId: string): Promise<RateLimitResult>;
}

export const RATE_LIMITER = Symbol('RATE_LIMITER');
