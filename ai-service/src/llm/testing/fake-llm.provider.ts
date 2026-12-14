import type {
  GenerateRequest,
  GenerateResult,
  LlmProvider,
  LlmStreamEvent,
  ToolCall,
} from '../domain/llm-provider.port';

// Em stream, "chunks" simula o texto chegando em pedaços; "error" falha depois deles
export type FakeReply =
  | string
  | { text?: string; toolCalls: ToolCall[] }
  | { chunks: string[]; error?: Error; toolCalls?: ToolCall[] }
  | Error;

export class FakeLlmProvider implements LlmProvider {
  readonly requests: GenerateRequest[] = [];

  constructor(
    private readonly replies: FakeReply[],
    readonly name = 'fake',
  ) {}

  generate(request: GenerateRequest): Promise<GenerateResult> {
    this.requests.push(request);
    const reply = this.replies.shift() ?? '';
    if (reply instanceof Error) {
      return Promise.reject(reply);
    }
    if (typeof reply !== 'string' && 'chunks' in reply && reply.error) {
      return Promise.reject(reply.error);
    }
    const { chunks, toolCalls } = toChunks(reply);
    return Promise.resolve(toResult(chunks.join(''), toolCalls));
  }

  async *stream(request: GenerateRequest): AsyncIterable<LlmStreamEvent> {
    this.requests.push(request);
    const reply = this.replies.shift() ?? '';
    await Promise.resolve();
    if (reply instanceof Error) throw reply;

    const { chunks, toolCalls } = toChunks(reply);
    for (const text of chunks) {
      // Respeita o cancelamento como o SDK: para de entregar pedaços
      if (request.signal?.aborted) {
        throw new DOMException('This operation was aborted', 'AbortError');
      }
      yield { type: 'text', text };
      // Como um stream real, cede a vez ao I/O entre os pedaços (ex.: o cliente desconectar)
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (typeof reply !== 'string' && 'chunks' in reply && reply.error) {
      throw reply.error;
    }
    yield { type: 'done', result: toResult(chunks.join(''), toolCalls) };
  }
}

const toChunks = (
  reply: Exclude<FakeReply, Error>,
): { chunks: string[]; toolCalls: ToolCall[] } => {
  if (typeof reply === 'string') {
    return { chunks: reply ? [reply] : [], toolCalls: [] };
  }
  if ('chunks' in reply) {
    return { chunks: reply.chunks, toolCalls: reply.toolCalls ?? [] };
  }
  return {
    chunks: reply.text ? [reply.text] : [],
    toolCalls: reply.toolCalls,
  };
};

const toResult = (text: string, toolCalls: ToolCall[]): GenerateResult => ({
  text,
  toolCalls,
  model: 'fake',
  usage: { inputTokens: 0, outputTokens: 0 },
});
