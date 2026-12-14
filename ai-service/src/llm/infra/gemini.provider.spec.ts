import type { GoogleGenAI } from '@google/genai';
import { LlmProviderError } from '../domain/llm-provider.error';
import { GeminiProvider } from './gemini.provider';

type GenerateContent = GoogleGenAI['models']['generateContent'];

// Cliente falso que imita o SDK: nunca responde e rejeita com AbortError quando o signal aborta
const hangingClient = () => {
  const generateContent = jest.fn<
    ReturnType<GenerateContent>,
    Parameters<GenerateContent>
  >(
    ({ config }) =>
      new Promise((_resolve, reject) => {
        config?.abortSignal?.addEventListener('abort', () =>
          reject(new DOMException('This operation was aborted', 'AbortError')),
        );
      }),
  );
  return {
    client: { models: { generateContent } } as unknown as GoogleGenAI,
    generateContent,
  };
};

const request = { messages: [{ role: 'user' as const, content: 'hi' }] };

describe('GeminiProvider', () => {
  it('aborts a call that exceeds the timeout with a retryable error', async () => {
    const { client } = hangingClient();
    const provider = new GeminiProvider(client, 'model-a', 20);

    const result = provider.generate(request);

    await expect(result).rejects.toBeInstanceOf(LlmProviderError);
    await expect(result).rejects.toMatchObject({ retryable: true });
  });

  it('sends a new abort signal on every call', async () => {
    const { client, generateContent } = hangingClient();
    const provider = new GeminiProvider(client, 'model-a', 20);

    await Promise.allSettled([
      provider.generate(request),
      provider.generate(request),
    ]);

    const [first, second] = generateContent.mock.calls.map(
      ([params]) => params.config?.abortSignal,
    );
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBeInstanceOf(AbortSignal);
    expect(first).not.toBe(second);
  });
});
