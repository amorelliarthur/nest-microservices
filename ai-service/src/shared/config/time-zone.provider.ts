import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TIME_ZONE } from '../zoned-date';
import type { Env } from './env.schema';

// AI_TIMEZONE is validated (and defaulted) by the env schema at startup
export const readTimeZone = (config: ConfigService<Env, true>): string =>
  config.get('AI_TIMEZONE', { infer: true });

export const timeZoneProvider: Provider = {
  provide: TIME_ZONE,
  inject: [ConfigService],
  useFactory: readTimeZone,
};
