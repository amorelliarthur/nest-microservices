import { Registry } from 'prom-client';
import { LlmProviderError } from '../domain/llm-provider.error';
import type {
  GenerateRequest,
  GenerateResult,
  LlmProvider,
} from '../domain/llm-provider.port';
import { collectStream } from '../testing/collect-stream';
import { FakeLlmProvider } from '../testing/fake-llm.provider';
import { createLlmMetrics } from './llm-metrics';
import { MeteredLlmProvider } from './metered-llm.provider';

const request: GenerateRequest = {
  messages: [{ role: 'user', content: 'Oi' }],
};

const result: GenerateResult = {
  text: 'ok',
  toolCalls: [],
  model: 'model-a',
  usage: { inputTokens: 120, outputTokens: 30 },
};

const providerThat = (
  outcome: GenerateResult | Error,
  name = 'gemini:model-a',
): LlmProvider => ({
  name,
  generate: () =>
    outcome instanceof Error
      ? Promise.reject(outcome)
      : Promise.resolve(outcome),
  // eslint-disable-next-line @typescript-eslint/require-await
  stream: async function* () {
    if (outcome instanceof Error) throw outcome;
    yield { type: 'done', result: outcome };
  },
});

// Relógio falso: cada leitura avança 250ms, então toda chamada dura 0,25s
const steppingClock = () => {
  let now = 0;
  return () => {
    now += 250;
    return now;
  };
};

const makeSut = (inner: LlmProvider) => {
  const registry = new Registry();
  const provider = new MeteredLlmProvider(
    inner,
    createLlmMetrics(registry),
    steppingClock(),
  );
  return { registry, provider };
};

const valueOf = async (
  registry: Registry,
  metric: string,
  labels: Record<string, string>,
) => {
  // Histogramas usam o nome base; _sum, _count e _bucket ficam em metricName de cada valor
  const samples = (await registry.getMetricsAsJSON()).flatMap((m) =>
    m.values.map((v) => ({
      ...v,
      name: (v as { metricName?: string }).metricName ?? m.name,
    })),
  );
  const sample = samples.find(
    (v) =>
      v.name === metric &&
      Object.entries(labels).every(([key, value]) => v.labels[key] === value),
  );
  return sample?.value;
};

describe('MeteredLlmProvider', () => {
  it('keeps the name of the provider it wraps', () => {
    const { provider } = makeSut(providerThat(result));

    expect(provider.name).toBe('gemini:model-a');
  });

  it('counts a successful call, its tokens and its duration', async () => {
    const { registry, provider } = makeSut(providerThat(result));

    await expect(provider.generate(request)).resolves.toBe(result);

    expect(
      await valueOf(registry, 'ai_llm_requests_total', {
        provider: 'gemini:model-a',
        outcome: 'success',
      }),
    ).toBe(1);
    expect(
      await valueOf(registry, 'ai_llm_tokens_total', {
        provider: 'gemini:model-a',
        type: 'input',
      }),
    ).toBe(120);
    expect(
      await valueOf(registry, 'ai_llm_tokens_total', {
        provider: 'gemini:model-a',
        type: 'output',
      }),
    ).toBe(30);
    expect(
      await valueOf(registry, 'ai_llm_request_duration_seconds_sum', {
        provider: 'gemini:model-a',
        outcome: 'success',
      }),
    ).toBeCloseTo(0.25);
  });

  it.each([
    [new LlmProviderError('overloaded', true, 503), 'retryable_error'],
    [new LlmProviderError('bad key', false, 401), 'permanent_error'],
    [new RangeError('bug'), 'unexpected_error'],
  ])(
    'counts a failed call by outcome and rethrows the same error (%s)',
    async (error, outcome) => {
      const { registry, provider } = makeSut(providerThat(error));

      await expect(provider.generate(request)).rejects.toBe(error);

      expect(
        await valueOf(registry, 'ai_llm_requests_total', {
          provider: 'gemini:model-a',
          outcome,
        }),
      ).toBe(1);
      expect(
        await valueOf(registry, 'ai_llm_request_duration_seconds_count', {
          provider: 'gemini:model-a',
          outcome,
        }),
      ).toBe(1);
    },
  );

  it('shares the metrics between providers, separated by provider label', async () => {
    const registry = new Registry();
    const metrics = createLlmMetrics(registry);
    const primary = new MeteredLlmProvider(
      providerThat(result, 'gemini:model-a'),
      metrics,
      steppingClock(),
    );
    const fallback = new MeteredLlmProvider(
      providerThat(result, 'gemini:model-b'),
      metrics,
      steppingClock(),
    );

    await primary.generate(request);
    await fallback.generate(request);
    await fallback.generate(request);

    expect(
      await valueOf(registry, 'ai_llm_requests_total', {
        provider: 'gemini:model-b',
        outcome: 'success',
      }),
    ).toBe(2);
    expect(
      await valueOf(registry, 'ai_llm_requests_total', {
        provider: 'gemini:model-a',
        outcome: 'success',
      }),
    ).toBe(1);
  });

  describe('stream', () => {
    it('counts a complete stream and the tokens of its final result', async () => {
      const { registry, provider } = makeSut(providerThat(result));

      await collectStream(provider.stream(request));

      expect(
        await valueOf(registry, 'ai_llm_requests_total', {
          provider: 'gemini:model-a',
          outcome: 'success',
        }),
      ).toBe(1);
      expect(
        await valueOf(registry, 'ai_llm_tokens_total', {
          provider: 'gemini:model-a',
          type: 'output',
        }),
      ).toBe(30);
    });

    it('counts a stream that fails in the middle by outcome', async () => {
      const { registry, provider } = makeSut(
        new FakeLlmProvider(
          [
            {
              chunks: ['Olá'],
              error: new LlmProviderError('overloaded', true, 503),
            },
          ],
          'gemini:model-a',
        ),
      );

      await expect(collectStream(provider.stream(request))).rejects.toThrow();

      expect(
        await valueOf(registry, 'ai_llm_requests_total', {
          provider: 'gemini:model-a',
          outcome: 'retryable_error',
        }),
      ).toBe(1);
    });

    it('counts a stream the consumer stopped reading as cancelled', async () => {
      const { registry, provider } = makeSut(
        new FakeLlmProvider([{ chunks: ['Olá', ' mundo'] }], 'gemini:model-a'),
      );

      for await (const event of provider.stream(request)) {
        if (event.type === 'text') break;
      }

      expect(
        await valueOf(registry, 'ai_llm_requests_total', {
          provider: 'gemini:model-a',
          outcome: 'cancelled',
        }),
      ).toBe(1);
    });

    it('counts a stream aborted by the caller as cancelled, not as a failure', async () => {
      const controller = new AbortController();
      const { registry, provider } = makeSut(
        new FakeLlmProvider([{ chunks: ['Olá', ' mundo'] }], 'gemini:model-a'),
      );

      const consume = async () => {
        for await (const event of provider.stream({
          ...request,
          signal: controller.signal,
        })) {
          if (event.type === 'text') controller.abort();
        }
      };

      await expect(consume()).rejects.toThrow();
      expect(
        await valueOf(registry, 'ai_llm_requests_total', {
          provider: 'gemini:model-a',
          outcome: 'cancelled',
        }),
      ).toBe(1);
    });
  });
});
