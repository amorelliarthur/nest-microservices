import { GoogleGenAI } from '@google/genai';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../shared/config/env.schema';
import { sleep } from '../../shared/sleep';
import { RetryingEmbeddingProvider } from '../application/retrying-embedding.provider';
import type { EmbeddingProvider } from '../domain/embedding-provider.port';
import { GeminiEmbeddingProvider } from './gemini-embedding.provider';

export const createEmbeddingProvider = (
  config: ConfigService<Env, true>,
): EmbeddingProvider => {
  const client = new GoogleGenAI({
    apiKey: config.getOrThrow<string>('GEMINI_API_KEY'),
  });
  return new RetryingEmbeddingProvider(
    new GeminiEmbeddingProvider(
      client,
      config.getOrThrow<string>('GEMINI_EMBEDDING_MODEL'),
      config.get('EMBEDDING_DIMENSIONS', { infer: true }),
    ),
    sleep,
  );
};
