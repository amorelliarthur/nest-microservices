import type {
  GenerateContentParameters,
  GenerateContentResponse,
  GoogleGenAI,
  Part,
} from '@google/genai';
import type {
  GenerateRequest,
  GenerateResult,
  LlmProvider,
  LlmStreamEvent,
} from '../domain/llm-provider.port';
import { toLlmProviderError } from './gemini.errors';
import {
  fromGeminiResponse,
  toGeminiContents,
  toGeminiTools,
} from './gemini.mapper';

export class GeminiProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly client: GoogleGenAI,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {
    this.name = `gemini:${model}`;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    let response: GenerateContentResponse;
    try {
      response = await this.client.models.generateContent(this.params(request));
    } catch (error) {
      throw toLlmProviderError(error);
    }

    return this.toResult(response, response.usageMetadata);
  }

  // Formato confirmado numa chamada real: o texto chega em pedaços (uma citação pode vir
  // dividida entre dois), uma chamada de tool vem num chunk próprio e o usageMetadata é acumulado
  async *stream(request: GenerateRequest): AsyncIterable<LlmStreamEvent> {
    const parts: Part[] = [];
    let usage: GenerateContentResponse['usageMetadata'];
    try {
      const chunks = await this.client.models.generateContentStream(
        this.params(request),
      );
      for await (const chunk of chunks) {
        usage = chunk.usageMetadata ?? usage;
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          parts.push(part);
          if (part.text && !part.thought) {
            yield { type: 'text', text: part.text };
          }
        }
      }
    } catch (error) {
      throw toLlmProviderError(error);
    }

    yield {
      type: 'done',
      result: this.toResult({ candidates: [{ content: { parts } }] }, usage),
    };
  }

  private params(request: GenerateRequest): GenerateContentParameters {
    // Um signal novo por chamada: o prazo vale para cada tentativa, não para o retry inteiro.
    // O signal de quem chamou (ex.: cliente que desconectou) também cancela
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return {
      model: this.model,
      contents: toGeminiContents(request.messages),
      config: {
        systemInstruction: request.system,
        maxOutputTokens: request.maxTokens ?? 1024,
        abortSignal: request.signal
          ? AbortSignal.any([timeout, request.signal])
          : timeout,
        ...(request.tools?.length
          ? { tools: toGeminiTools(request.tools) }
          : {}),
      },
    };
  }

  private toResult(
    response: Pick<GenerateContentResponse, 'candidates'>,
    usage: GenerateContentResponse['usageMetadata'],
  ): GenerateResult {
    const { text, toolCalls } = fromGeminiResponse(response);
    return {
      text,
      toolCalls,
      model: this.model,
      usage: {
        inputTokens: usage?.promptTokenCount ?? 0,
        outputTokens: usage?.candidatesTokenCount ?? 0,
      },
    };
  }
}
