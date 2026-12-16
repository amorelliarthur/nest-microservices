import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './env.schema';

// Shared by the HTTP app and the knowledge CLI, so neither can skip the env schema
export const AppConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  validate: validateEnv,
});
