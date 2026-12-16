import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AssistantModule } from './assistant/assistant.module';
import { MetricsModule } from './metrics/metrics.module';
import { validateEnv } from './shared/config/env.schema';
import { InternalAuthModule } from './shared/auth/internal-auth.module';
import { UserContextGuard } from './shared/auth/user-context.guard';
import { TransactionsModule } from './transactions/transactions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    InternalAuthModule,
    MetricsModule,
    TransactionsModule,
    AssistantModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: UserContextGuard }],
})
export class AppModule {}
