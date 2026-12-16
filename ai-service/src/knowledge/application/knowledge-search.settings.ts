import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../shared/config/env.schema';

export const KNOWLEDGE_SEARCH_SETTINGS = Symbol('KNOWLEDGE_SEARCH_SETTINGS');

export interface KnowledgeSearchSettings {
  limit: number;
  maxDistance: number;
}

export const DEFAULT_SEARCH_LIMIT = 4;

// KNOWLEDGE_MAX_DISTANCE is validated (and defaulted) by the env schema at startup
export const createKnowledgeSearchSettings = (
  config: ConfigService<Env, true>,
): KnowledgeSearchSettings => ({
  limit: DEFAULT_SEARCH_LIMIT,
  maxDistance: config.get('KNOWLEDGE_MAX_DISTANCE', { infer: true }),
});
