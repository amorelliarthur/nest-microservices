import { Module } from '@nestjs/common';
import type { Pool } from 'pg';
import { LlmModule } from '../llm/llm.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { DatabaseModule } from '../shared/database/database.module';
import { PG_POOL } from '../shared/database/pg-pool.provider';
import { ClassifyTransactionUseCase } from './application/classify-transaction.use-case';
import { ClassifyTransactionsBatchUseCase } from './application/classify-transactions-batch.use-case';
import { TransactionCategorizer } from './application/transaction-categorizer';
import { TRANSACTION_CATEGORY_REPOSITORY } from './domain/transaction-category-repository.port';
import { PgTransactionCategoryRepository } from './infra/pg-transaction-category.repository';
import { TransactionsController } from './presentation/transactions.controller';

@Module({
  imports: [LlmModule, DatabaseModule, RateLimitModule],
  controllers: [TransactionsController],
  providers: [
    ClassifyTransactionUseCase,
    ClassifyTransactionsBatchUseCase,
    {
      provide: TRANSACTION_CATEGORY_REPOSITORY,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgTransactionCategoryRepository(pool),
    },
    TransactionCategorizer,
  ],
  exports: [TransactionCategorizer],
})
export class TransactionsModule {}
