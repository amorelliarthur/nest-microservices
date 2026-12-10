import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Pool } from 'pg';
import { LlmModule } from '../llm/llm.module';
import { DatabaseModule } from '../shared/database/database.module';
import { PG_POOL } from '../shared/database/pg-pool.provider';
import { IngestionService } from './application/ingestion.service';
import { KnowledgeSearchService } from './application/knowledge-search.service';
import {
  createKnowledgeSearchSettings,
  KNOWLEDGE_SEARCH_SETTINGS,
} from './application/knowledge-search.settings';
import { KNOWLEDGE_REPOSITORY } from './domain/knowledge-repository.port';
import { PgKnowledgeRepository } from './infra/pg-knowledge.repository';

@Module({
  imports: [LlmModule, DatabaseModule],
  providers: [
    {
      provide: KNOWLEDGE_REPOSITORY,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgKnowledgeRepository(pool),
    },
    {
      provide: KNOWLEDGE_SEARCH_SETTINGS,
      inject: [ConfigService],
      useFactory: createKnowledgeSearchSettings,
    },
    IngestionService,
    KnowledgeSearchService,
  ],
  exports: [KNOWLEDGE_REPOSITORY, IngestionService, KnowledgeSearchService],
})
export class KnowledgeModule {}
