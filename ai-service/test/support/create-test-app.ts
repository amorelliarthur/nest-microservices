import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { CONVERSATION_REPOSITORY } from '../../src/assistant/domain/conversation-repository.port';
import { FakeConversationRepository } from '../../src/assistant/testing/fake-conversation.repository';
import { TRANSACTION_PROPOSAL_REPOSITORY } from '../../src/assistant/domain/transaction-proposal-repository.port';
import { FakeTransactionProposalRepository } from '../../src/assistant/testing/fake-transaction-proposal.repository';
import { FINANCIAL_CLIENT } from '../../src/financial/domain/financial-client.port';
import type { FinancialClient } from '../../src/financial/domain/financial-client.port';
import { FakeFinancialClient } from '../../src/financial/testing/fake-financial.client';
import { RATE_LIMITER } from '../../src/rate-limit/domain/rate-limiter.port';
import { FakeRateLimiter } from '../../src/rate-limit/testing/fake-rate-limiter';
import { KNOWLEDGE_REPOSITORY } from '../../src/knowledge/domain/knowledge-repository.port';
import { PG_POOL } from '../../src/shared/database/pg-pool.provider';
import { InternalTokenVerifier } from '../../src/shared/auth/internal-token.verifier';
import { createInternalTokenTestKit } from '../../src/shared/auth/testing/internal-token.testing';
import { FakeKnowledgeRepository } from '../../src/knowledge/testing/fake-knowledge.repository';
import { EMBEDDING_PROVIDER } from '../../src/llm/domain/embedding-provider.port';
import { LLM_PROVIDER } from '../../src/llm/domain/llm-provider.port';
import { FakeEmbeddingProvider } from '../../src/llm/testing/fake-embedding.provider';
import { FakeLlmProvider } from '../../src/llm/testing/fake-llm.provider';
import type { FakeReply } from '../../src/llm/testing/fake-llm.provider';
import { TRANSACTION_CATEGORY_REPOSITORY } from '../../src/transactions/domain/transaction-category-repository.port';
import { FakeTransactionCategoryRepository } from '../../src/transactions/testing/fake-transaction-category.repository';

export interface TestAppOptions {
  llmReplies?: FakeReply[];
  financial?: FinancialClient;
  embeddings?: FakeEmbeddingProvider;
  knowledge?: FakeKnowledgeRepository;
  transactionCategories?: FakeTransactionCategoryRepository;
  conversations?: FakeConversationRepository;
  proposals?: FakeTransactionProposalRepository;
  rateLimiter?: FakeRateLimiter;
}

// Único lugar que monta a app de teste: TODA dependência externa é trocada por fake aqui
export const createTestApp = async ({
  llmReplies = [],
  financial = new FakeFinancialClient({}),
  embeddings = new FakeEmbeddingProvider(),
  knowledge = new FakeKnowledgeRepository(),
  transactionCategories = new FakeTransactionCategoryRepository(),
  conversations = new FakeConversationRepository(),
  proposals = new FakeTransactionProposalRepository(),
  // Sem limite por padrão: só os testes de rate limit configuram um
  rateLimiter = new FakeRateLimiter(),
}: TestAppOptions = {}) => {
  const llm = new FakeLlmProvider(llmReplies);
  // Keys generated per app: tests issue tokens like the auth service would
  const tokens = createInternalTokenTestKit();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LLM_PROVIDER)
    .useValue(llm)
    .overrideProvider(FINANCIAL_CLIENT)
    .useValue(financial)
    .overrideProvider(EMBEDDING_PROVIDER)
    .useValue(embeddings)
    // Sem o override do pool, o CI tentaria conectar com um DATABASE_URL que não existe
    .overrideProvider(PG_POOL)
    .useValue({ end: () => Promise.resolve() })
    .overrideProvider(KNOWLEDGE_REPOSITORY)
    .useValue(knowledge)
    .overrideProvider(TRANSACTION_CATEGORY_REPOSITORY)
    .useValue(transactionCategories)
    .overrideProvider(CONVERSATION_REPOSITORY)
    .useValue(conversations)
    .overrideProvider(TRANSACTION_PROPOSAL_REPOSITORY)
    .useValue(proposals)
    .overrideProvider(RATE_LIMITER)
    .useValue(rateLimiter)
    // Without this override the CI (no .env) would have no public key
    .overrideProvider(InternalTokenVerifier)
    .useValue(new InternalTokenVerifier(tokens.publicKey))
    .compile();

  const app: INestApplication<App> = moduleRef.createNestApplication();
  await app.init();
  // Headers the gateway would send for this user
  const authHeaders = (userId: string, role = 'USER') => ({
    'x-internal-token': tokens.issue(userId, role),
  });

  return { app, llm, authHeaders };
};
