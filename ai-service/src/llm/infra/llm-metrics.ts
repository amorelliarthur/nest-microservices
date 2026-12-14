import { Counter, Histogram } from 'prom-client';
import type { Registry } from 'prom-client';

export type LlmCallOutcome =
  | 'success'
  | 'retryable_error'
  | 'permanent_error'
  | 'unexpected_error'
  // Stream interrompido por quem chamou (cliente desconectou ou parou de ler)
  | 'cancelled';

export interface LlmMetrics {
  requests: Counter<'provider' | 'outcome'>;
  tokens: Counter<'provider' | 'type'>;
  duration: Histogram<'provider' | 'outcome'>;
}

// Created once per registry and shared by every model of the chain
export const createLlmMetrics = (registry: Registry): LlmMetrics => ({
  requests: new Counter({
    name: 'ai_llm_requests_total',
    help: 'LLM calls (each retry attempt counts), by provider and outcome',
    labelNames: ['provider', 'outcome'],
    registers: [registry],
  }),
  tokens: new Counter({
    name: 'ai_llm_tokens_total',
    help: 'Tokens reported by the LLM provider, by provider and type (input/output)',
    labelNames: ['provider', 'type'],
    registers: [registry],
  }),
  duration: new Histogram({
    name: 'ai_llm_request_duration_seconds',
    help: 'Duration of each LLM call in seconds, by provider and outcome',
    labelNames: ['provider', 'outcome'],
    buckets: [0.25, 0.5, 1, 2, 5, 10, 20, 30],
    registers: [registry],
  }),
});
