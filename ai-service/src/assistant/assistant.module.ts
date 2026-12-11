import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { Pool } from 'pg';
import { FinancialDataService } from '../financial/application/financial-data.service';
import { FinancialModule } from '../financial/financial.module';
import { KnowledgeSearchService } from '../knowledge/application/knowledge-search.service';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { LlmModule } from '../llm/llm.module';
import { DatabaseModule } from '../shared/database/database.module';
import { PG_POOL } from '../shared/database/pg-pool.provider';
import { CLOCK } from '../shared/clock';
import { sleep } from '../shared/sleep';
import { TransactionCategorizer } from '../transactions/application/transaction-categorizer';
import { TransactionsModule } from '../transactions/transactions.module';
import type { Clock } from '../shared/clock';
import { AskAssistantUseCase } from './application/ask-assistant.use-case';
import { createFinancialTools } from './application/tools/financial-tools';
import { createKnowledgeTools } from './application/tools/knowledge-tools';
import { ToolRegistry } from './application/tools/tool-registry';
import { CONVERSATION_REPOSITORY } from './domain/conversation-repository.port';
import { PgConversationRepository } from './infra/pg-conversation.repository';
import { AgentLoopLimitExceptionFilter } from './presentation/agent-loop-limit-exception.filter';
import { AssistantController } from './presentation/assistant.controller';
import { ConversationNotFoundExceptionFilter } from './presentation/conversation-not-found-exception.filter';

const systemClock: Clock = () => new Date();

@Module({
  imports: [
    LlmModule,
    FinancialModule,
    KnowledgeModule,
    TransactionsModule,
    DatabaseModule,
  ],
  controllers: [AssistantController],
  providers: [
    {
      provide: ToolRegistry,
      inject: [
        FinancialDataService,
        KnowledgeSearchService,
        TransactionCategorizer,
      ],
      useFactory: (
        financialData: FinancialDataService,
        knowledgeSearch: KnowledgeSearchService,
        categorizer: TransactionCategorizer,
      ) =>
        new ToolRegistry([
          ...createFinancialTools(financialData, categorizer, {
            sleep,
            random: Math.random,
          }),
          ...createKnowledgeTools(knowledgeSearch),
        ]),
    },
    { provide: CLOCK, useValue: systemClock },
    { provide: APP_FILTER, useClass: AgentLoopLimitExceptionFilter },
    { provide: APP_FILTER, useClass: ConversationNotFoundExceptionFilter },
    {
      provide: CONVERSATION_REPOSITORY,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgConversationRepository(pool),
    },
    AskAssistantUseCase,
  ],
})
export class AssistantModule {}
