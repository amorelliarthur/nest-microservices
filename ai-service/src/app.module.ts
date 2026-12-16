import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AssistantModule } from './assistant/assistant.module';
import { MetricsModule } from './metrics/metrics.module';
import { AppConfigModule } from './shared/config/app-config.module';
import { InternalAuthModule } from './shared/auth/internal-auth.module';
import { UserContextGuard } from './shared/auth/user-context.guard';
import { TransactionsModule } from './transactions/transactions.module';

@Module({
  imports: [
    AppConfigModule,
    InternalAuthModule,
    MetricsModule,
    TransactionsModule,
    AssistantModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: UserContextGuard }],
})
export class AppModule {}
