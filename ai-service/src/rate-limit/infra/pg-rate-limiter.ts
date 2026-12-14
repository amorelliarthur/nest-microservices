import type { Pool } from 'pg';
import type { RateLimiter, RateLimitResult } from '../domain/rate-limiter.port';
import type { RateLimitConfig } from './rate-limit.config';

interface HitRow {
  hits: number;
  retry_after: number;
}

// Janela fixa calculada com o relógio do PostgreSQL, igual para todas as instâncias.
// Uma única instrução: o ON CONFLICT soma de forma atômica, então requisições
// simultâneas não perdem contagens, e as janelas antigas do usuário são apagadas
export class PgRateLimiter implements RateLimiter {
  constructor(
    private readonly pool: Pool,
    private readonly config: RateLimitConfig,
  ) {}

  async hit(userId: string): Promise<RateLimitResult> {
    const { rows } = await this.pool.query<HitRow>(
      `WITH current_window AS (
         SELECT date_bin(make_interval(secs => $2), now(), timestamptz 'epoch') AS start
       ),
       cleanup AS (
         DELETE FROM user_rate_limits
         WHERE user_id = $1
           AND window_start < (SELECT start FROM current_window)
       )
       INSERT INTO user_rate_limits (user_id, window_start, hits)
       SELECT $1, start, 1 FROM current_window
       ON CONFLICT (user_id, window_start)
         DO UPDATE SET hits = user_rate_limits.hits + 1
       RETURNING hits,
         GREATEST(1, CEIL(EXTRACT(EPOCH FROM
           window_start + make_interval(secs => $2) - now())))::int AS retry_after`,
      [userId, this.config.windowSeconds],
    );
    const { hits, retry_after } = rows[0];
    return {
      allowed: hits <= this.config.maxRequests,
      retryAfterSeconds: retry_after,
    };
  }
}
