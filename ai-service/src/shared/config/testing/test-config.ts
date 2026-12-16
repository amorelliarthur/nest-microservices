import { ConfigService } from '@nestjs/config';
import { type Env, validateEnv } from '../env.schema';

// Same path as the app: raw variables go through the schema before reaching the factories
export const testConfig = (env: Record<string, string> = {}) =>
  new ConfigService<Env, true>(validateEnv(env));
