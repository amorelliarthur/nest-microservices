import { LlmProviderError } from '../domain/llm-provider.error';
import type {
  GenerateRequest,
  GenerateResult,
  LlmProvider,
  LlmStreamEvent,
} from '../domain/llm-provider.port';
import type { LlmCallOutcome, LlmMetrics } from './llm-metrics';

const outcomeOf = (error: unknown): LlmCallOutcome => {
  if (!(error instanceof LlmProviderError)) return 'unexpected_error';
  return error.retryable ? 'retryable_error' : 'permanent_error';
};

// Decorator: measures each call to the wrapped provider without changing its result.
// Placed inside the retry, so every attempt (and every model of the fallback) is counted
export class MeteredLlmProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly inner: LlmProvider,
    private readonly metrics: LlmMetrics,
    // Milliseconds from a monotonic clock; injectable so tests control the duration
    private readonly now: () => number = () => performance.now(),
  ) {
    this.name = inner.name;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const startedAt = this.now();
    try {
      const result = await this.inner.generate(request);
      this.record('success', startedAt);
      this.countTokens(result);
      return result;
    } catch (error) {
      this.record(outcomeOf(error), startedAt);
      throw error;
    }
  }

  private countTokens(result: GenerateResult): void {
    this.metrics.tokens.inc(
      { provider: this.name, type: 'input' },
      result.usage.inputTokens,
    );
    this.metrics.tokens.inc(
      { provider: this.name, type: 'output' },
      result.usage.outputTokens,
    );
  }

  private record(outcome: LlmCallOutcome, startedAt: number): void {
    const labels = { provider: this.name, outcome };
    this.metrics.requests.inc(labels);
    this.metrics.duration.observe(labels, (this.now() - startedAt) / 1000);
  }

  // Mede o stream inteiro, da abertura ao último evento
  async *stream(request: GenerateRequest): AsyncIterable<LlmStreamEvent> {
    const startedAt = this.now();
    let outcome: LlmCallOutcome = 'cancelled';
    try {
      for await (const event of this.inner.stream(request)) {
        if (event.type === 'done') {
          outcome = 'success';
          this.countTokens(event.result);
        }
        yield event;
      }
    } catch (error) {
      outcome = request.signal?.aborted ? 'cancelled' : outcomeOf(error);
      throw error;
    } finally {
      // Sem "done" nem erro: o consumidor parou de ler antes do fim
      this.record(outcome, startedAt);
    }
  }
}
