import { ApiError } from '@google/genai';
import type { GenerateContentResponse, GoogleGenAI } from '@google/genai';
import type { LlmStreamEvent } from '../domain/llm-provider.port';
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

  describe('stream', () => {
    // Chunks no formato observado numa chamada real ao Gemini
    const chunk = (
      parts: Record<string, unknown>[],
      usage?: { in: number; out: number },
      finishReason?: string,
    ) =>
      ({
        candidates: [{ content: { parts }, finishReason }],
        usageMetadata: usage
          ? { promptTokenCount: usage.in, candidatesTokenCount: usage.out }
          : undefined,
      }) as unknown as GenerateContentResponse;

    const streamingClient = (
      chunks: GenerateContentResponse[],
      failAfter?: Error,
    ) => {
      const generateContentStream = jest.fn(() =>
        Promise.resolve(
          (async function* () {
            for (const c of chunks) {
              await Promise.resolve();
              yield c;
            }
            if (failAfter) throw failAfter;
          })(),
        ),
      );
      return {
        client: { models: { generateContentStream } } as unknown as GoogleGenAI,
        generateContentStream,
      };
    };

    const collect = async (events: AsyncIterable<LlmStreamEvent>) => {
      const all: LlmStreamEvent[] = [];
      for await (const event of events) all.push(event);
      return all;
    };

    it('yields the text as it arrives and ends with the full result', async () => {
      const { client } = streamingClient([
        chunk([{ text: 'A reserva' }], { in: 10, out: 1 }),
        chunk([{ text: ' de emergência [educacao-reserva#o-que' }], {
          in: 10,
          out: 8,
        }),
        chunk([{ text: '-e].' }], { in: 10, out: 12 }),
        chunk([{ text: '' }], { in: 10, out: 12 }, 'STOP'),
      ]);
      const provider = new GeminiProvider(client, 'model-a', 1000);

      const events = await collect(provider.stream(request));

      expect(events).toEqual([
        { type: 'text', text: 'A reserva' },
        { type: 'text', text: ' de emergência [educacao-reserva#o-que' },
        { type: 'text', text: '-e].' },
        {
          type: 'done',
          result: {
            text: 'A reserva de emergência [educacao-reserva#o-que-e].',
            toolCalls: [],
            model: 'model-a',
            // O usageMetadata é acumulado: vale o do último chunk
            usage: { inputTokens: 10, outputTokens: 12 },
          },
        },
      ]);
    });

    it('returns tool calls (with the thought signature) only in the final result', async () => {
      const { client } = streamingClient([
        chunk(
          [
            {
              functionCall: { id: 'c1', name: 'list_accounts', args: {} },
              thoughtSignature: 'sig',
            },
          ],
          { in: 41, out: 10 },
        ),
        chunk([{ text: '' }], { in: 41, out: 10 }, 'STOP'),
      ]);
      const provider = new GeminiProvider(client, 'model-a', 1000);

      const events = await collect(provider.stream(request));

      expect(events).toEqual([
        {
          type: 'done',
          result: {
            text: '',
            toolCalls: [
              {
                id: 'c1',
                name: 'list_accounts',
                arguments: {},
                providerData: { thoughtSignature: 'sig' },
              },
            ],
            model: 'model-a',
            usage: { inputTokens: 41, outputTokens: 10 },
          },
        },
      ]);
    });

    it('never yields thought parts', async () => {
      const { client } = streamingClient([
        chunk([{ text: 'pensando...', thought: true }, { text: 'Olá' }]),
      ]);
      const provider = new GeminiProvider(client, 'model-a', 1000);

      const events = await collect(provider.stream(request));

      expect(events[0]).toEqual({ type: 'text', text: 'Olá' });
      expect(events).toHaveLength(2);
    });

    it('converts a failure to open the stream into an LlmProviderError', async () => {
      const generateContentStream = jest.fn(() =>
        Promise.reject(new ApiError({ message: 'overloaded', status: 503 })),
      );
      const client = {
        models: { generateContentStream },
      } as unknown as GoogleGenAI;
      const provider = new GeminiProvider(client, 'model-a', 1000);

      await expect(collect(provider.stream(request))).rejects.toMatchObject({
        retryable: true,
        status: 503,
      });
    });

    it('converts a failure in the middle of the stream into an LlmProviderError', async () => {
      const { client } = streamingClient(
        [chunk([{ text: 'Olá' }])],
        new DOMException('This operation was aborted', 'AbortError'),
      );
      const provider = new GeminiProvider(client, 'model-a', 1000);

      await expect(collect(provider.stream(request))).rejects.toBeInstanceOf(
        LlmProviderError,
      );
    });

    it('aborts the call when the caller signal aborts, besides the timeout', async () => {
      const { client, generateContentStream } = streamingClient([
        chunk([{ text: 'Olá' }]),
      ]);
      const provider = new GeminiProvider(client, 'model-a', 1000);
      const caller = new AbortController();

      await collect(provider.stream({ ...request, signal: caller.signal }));
      const calls = generateContentStream.mock.calls as unknown as [
        { config: { abortSignal: AbortSignal } },
      ][];
      const signal = calls[0][0].config.abortSignal;
      expect(signal.aborted).toBe(false);
      caller.abort();
      expect(signal.aborted).toBe(true);
    });
  });
});
