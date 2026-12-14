import { GoogleGenAI } from '@google/genai';
import type { ConfigService } from '@nestjs/config';
import type { Registry } from 'prom-client';
import { z } from 'zod';
import { sleep } from '../../shared/sleep';
import { FallbackLlmProvider } from '../application/fallback-llm.provider';
import { RetryingLlmProvider } from '../application/retrying-llm.provider';
import type { LlmProvider } from '../domain/llm-provider.port';
import { GeminiProvider } from './gemini.provider';
import { createLlmMetrics } from './llm-metrics';
import { MeteredLlmProvider } from './metered-llm.provider';

// Sem um prazo, o SDK espera até 10 minutos. No pior caso (3 tentativas x 2 modelos x 20s),
// uma chamada leva cerca de 2 minutos, mais as esperas do retry
const DEFAULT_TIMEOUT_MS = 20_000;
const timeoutSchema = z.coerce.number().int().positive();

// Fail fast: configuração inválida impede o serviço de subir, com mensagem clara
const readTimeout = (config: ConfigService): number => {
  const raw = config.get<string>('GEMINI_TIMEOUT_MS');
  const timeout = timeoutSchema.safeParse(raw ?? DEFAULT_TIMEOUT_MS);
  if (!timeout.success) {
    throw new Error(
      `Invalid GEMINI_TIMEOUT_MS "${raw}": expected a positive integer in milliseconds`,
    );
  }
  return timeout.data;
};

// Monta a cadeia de providers a partir da configuração
export const createLlmProvider = (
  config: ConfigService,
  registry: Registry,
): LlmProvider => {
  const timeoutMs = readTimeout(config);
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
