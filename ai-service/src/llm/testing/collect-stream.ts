import type { LlmStreamEvent } from '../domain/llm-provider.port';

// Consome um stream inteiro: nos testes, o que importa é a sequência de eventos
export const collectStream = async (
  events: AsyncIterable<LlmStreamEvent>,
): Promise<LlmStreamEvent[]> => {
  const all: LlmStreamEvent[] = [];
  for await (const event of events) all.push(event);
  return all;
};

export const streamedText = (events: LlmStreamEvent[]): string =>
  events.map((e) => (e.type === 'text' ? e.text : '')).join('');
