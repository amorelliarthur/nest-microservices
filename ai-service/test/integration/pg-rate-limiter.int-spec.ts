import { Pool } from 'pg';
import { PgRateLimiter } from '../../src/rate-limit/infra/pg-rate-limiter';

// global-setup already checked that the connected database ends with _test
const url = process.env.TEST_DATABASE_URL;

describe('PgRateLimiter (integration)', () => {
  const pool = new Pool({ connectionString: url });

  beforeEach(async () => {
    await pool.query('TRUNCATE user_rate_limits');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('allows up to the limit in the window and blocks the next request', async () => {
    const limiter = new PgRateLimiter(pool, {
      maxRequests: 2,
      windowSeconds: 3600,
    });

    const results = [
      await limiter.hit('user-1'),
      await limiter.hit('user-1'),
      await limiter.hit('user-1'),
    ];

    expect(results.map((r) => r.allowed)).toEqual([true, true, false]);
    expect(results[2].retryAfterSeconds).toBeGreaterThan(0);
    expect(results[2].retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it('keeps the count of each user apart', async () => {
    const limiter = new PgRateLimiter(pool, {
      maxRequests: 1,
      windowSeconds: 3600,
    });

    await limiter.hit('user-1');

    await expect(limiter.hit('user-2')).resolves.toMatchObject({
      allowed: true,
    });
  });

  it('counts concurrent requests without losing any', async () => {
    const limiter = new PgRateLimiter(pool, {
      maxRequests: 5,
      windowSeconds: 3600,
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, () => limiter.hit('user-1')),
    );

    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it('starts a new count in a new window and deletes the old windows of the user', async () => {
    const limiter = new PgRateLimiter(pool, {
      maxRequests: 1,
      windowSeconds: 3600,
    });
    await pool.query(
      `INSERT INTO user_rate_limits (user_id, window_start, hits)
       VALUES ('user-1', now() - interval '2 hours', 99)`,
    );

    await expect(limiter.hit('user-1')).resolves.toMatchObject({
      allowed: true,
    });
    const { rows } = await pool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM user_rate_limits WHERE user_id = 'user-1'`,
    );
    expect(rows[0].total).toBe(1);
  });
});
