import { ConfigService } from '@nestjs/config';
import { Registry } from 'prom-client';
import { createLlmProvider } from './llm-provider.factory';

const config = (env: Record<string, string>) =>
  new ConfigService({ GEMINI_API_KEY: 'test-key', ...env });

describe('createLlmProvider', () => {
  it('uses only the primary model when no fallback is configured', () => {
    const provider = createLlmProvider(
      config({ GEMINI_MODEL: 'model-a' }),
      new Registry(),
    );

    expect(provider.name).toBe('gemini:model-a');
  });

  it('chains the fallback model after the primary', () => {
    const provider = createLlmProvider(
      config({ GEMINI_MODEL: 'model-a', GEMINI_FALLBACK_MODEL: 'model-b' }),
      new Registry(),
    );

    expect(provider.name).toBe('gemini:model-a -> gemini:model-b');
  });

  it('accepts a valid GEMINI_TIMEOUT_MS', () => {
    expect(() =>
      createLlmProvider(
        config({ GEMINI_MODEL: 'model-a', GEMINI_TIMEOUT_MS: '15000' }),
        new Registry(),
      ),
    ).not.toThrow();
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'refuses to start with GEMINI_TIMEOUT_MS "%s"',
    (value) => {
      expect(() =>
        createLlmProvider(
          config({ GEMINI_MODEL: 'model-a', GEMINI_TIMEOUT_MS: value }),
          new Registry(),
        ),
      ).toThrow(/Invalid GEMINI_TIMEOUT_MS/);
    },
  );

  it('registers the LLM metrics in the given registry', async () => {
    const registry = new Registry();

    createLlmProvider(config({ GEMINI_MODEL: 'model-a' }), registry);

    const names = (await registry.getMetricsAsJSON()).map((m) => m.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'ai_llm_requests_total',
        'ai_llm_tokens_total',
        'ai_llm_request_duration_seconds',
      ]),
    );
  });
});
