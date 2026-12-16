import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import type { Env } from '../shared/config/env.schema';
import { DatabaseModule } from '../shared/database/database.module';
import { PG_POOL } from '../shared/database/pg-pool.provider';
import { RATE_LIMITER } from './domain/rate-limiter.port';
import { PgRateLimiter } from './infra/pg-rate-limiter';
import { readRateLimitConfig } from './infra/rate-limit.config';
import { UserRateLimitGuard } from './presentation/user-rate-limit.guard';

@Module({
  imports: [DatabaseModule],
  providers: [
    {
      provide: RATE_LIMITER,
      inject: [PG_POOL, ConfigService],
      useFactory: (pool: Pool, config: ConfigService<Env, true>) =>
        new PgRateLimiter(pool, readRateLimitConfig(config)),
    },
    UserRateLimitGuard,
  ],
  exports: [RATE_LIMITER, UserRateLimitGuard],
})
export class RateLimitModule {}
