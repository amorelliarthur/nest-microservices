import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { Pool } from 'pg';
import { FinancialDataService } from '../financial/application/financial-data.service';
import { FinancialModule } from '../financial/financial.module';
import { KnowledgeSearchService } from '../knowledge/application/knowledge-search.service';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { LlmModule } from '../llm/llm.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { DatabaseModule } from '../shared/database/database.module';
import { PG_POOL } from '../shared/database/pg-pool.provider';
import { CLOCK } from '../shared/clock';
import { timeZoneProvider } from '../shared/config/time-zone.provider';
import { TIME_ZONE } from '../shared/zoned-date';
import { sleep } from '../shared/sleep';
import { TransactionCategorizer } from '../transactions/application/transaction-categorizer';
import { TransactionsModule } from '../transactions/transactions.module';
import type { Clock } from '../shared/clock';
import { AskAssistantUseCase } from './application/ask-assistant.use-case';
import { DecideProposalUseCase } from './application/decide-proposal.use-case';
import { createFinancialTools } from './application/tools/financial-tools';
import { createKnowledgeTools } from './application/tools/knowledge-tools';
import { createProposalTools } from './application/tools/proposal-tools';
import { ToolRegistry } from './application/tools/tool-registry';
import { CONVERSATION_REPOSITORY } from './domain/conversation-repository.port';
import { TRANSACTION_PROPOSAL_REPOSITORY } from './domain/transaction-proposal-repository.port';
import type { TransactionProposalRepository } from './domain/transaction-proposal-repository.port';
import { PgTransactionProposalRepository } from './infra/pg-transaction-proposal.repository';
import { PgConversationRepository } from './infra/pg-conversation.repository';
import { AgentLoopLimitExceptionFilter } from './presentation/agent-loop-limit-exception.filter';
import { AssistantController } from './presentation/assistant.controller';
import { ConversationNotFoundExceptionFilter } from './presentation/conversation-not-found-exception.filter';
import { ProposalExceptionFilter } from './presentation/proposal-exception.filter';
import { ProposalsController } from './presentation/proposals.controller';

const systemClock: Clock = () => new Date();

@Module({
  imports: [
    LlmModule,
    RateLimitModule,
    FinancialModule,
    KnowledgeModule,
    TransactionsModule,
    DatabaseModule,
  ],
  controllers: [AssistantController, ProposalsController],
  providers: [
    {
      provide: ToolRegistry,
      inject: [
        FinancialDataService,
        KnowledgeSearchService,
        TransactionCategorizer,
        TRANSACTION_PROPOSAL_REPOSITORY,
        TIME_ZONE,
      ],
      useFactory: (
        financialData: FinancialDataService,
        knowledgeSearch: KnowledgeSearchService,
        categorizer: TransactionCategorizer,
        proposals: TransactionProposalRepository,
        timeZone: string,
      ) => {
        const retry = { sleep, random: Math.random };
        return new ToolRegistry([
          ...createFinancialTools(financialData, categorizer, retry, timeZone),
          ...createKnowledgeTools(knowledgeSearch),
          ...createProposalTools(financialData, proposals, retry, timeZone),
        ]);
      },
    },
    { provide: CLOCK, useValue: systemClock },
    timeZoneProvider,
    { provide: APP_FILTER, useClass: AgentLoopLimitExceptionFilter },
    { provide: APP_FILTER, useClass: ConversationNotFoundExceptionFilter },
    { provide: APP_FILTER, useClass: ProposalExceptionFilter },
    {
      provide: CONVERSATION_REPOSITORY,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgConversationRepository(pool),
    },
    {
      provide: TRANSACTION_PROPOSAL_REPOSITORY,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgTransactionProposalRepository(pool),
    },
    AskAssistantUseCase,
    DecideProposalUseCase,
  ],
})
export class AssistantModule {}
