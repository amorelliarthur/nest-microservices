import { GoogleGenAI } from '@google/genai';
import type { ConfigService } from '@nestjs/config';
import type { Registry } from 'prom-client';
import type { Env } from '../../shared/config/env.schema';
import { sleep } from '../../shared/sleep';
import { FallbackLlmProvider } from '../application/fallback-llm.provider';
import { RetryingLlmProvider } from '../application/retrying-llm.provider';
import type { LlmProvider } from '../domain/llm-provider.port';
import { GeminiProvider } from './gemini.provider';
import { createLlmMetrics } from './llm-metrics';
import { MeteredLlmProvider } from './metered-llm.provider';

// Monta a cadeia de providers a partir da configuração
export const createLlmProvider = (
  config: ConfigService<Env, true>,
  registry: Registry,
): LlmProvider => {
  const timeoutMs = config.get('GEMINI_TIMEOUT_MS', { infer: true });
  const client = new GoogleGenAI({
    apiKey: config.getOrThrow<string>('GEMINI_API_KEY'),
  });
  const models = [
    config.getOrThrow<string>('GEMINI_MODEL'),
    config.get<string>('GEMINI_FALLBACK_MODEL'),
  ].filter((model): model is string => Boolean(model));

  const metrics = createLlmMetrics(registry);

  // Cada modelo tem seu próprio retry; o fallback só entra quando as tentativas se esgotam.
  // As métricas ficam dentro do retry, então cada tentativa é medida
  return new FallbackLlmProvider(
    models.map(
      (model) =>
        new RetryingLlmProvider(
          new MeteredLlmProvider(
            new GeminiProvider(client, model, timeoutMs),
            metrics,
          ),
          sleep,
        ),
    ),
  );
};
