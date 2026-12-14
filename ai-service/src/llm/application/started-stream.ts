import type {
  GenerateRequest,
  LlmProvider,
  LlmStreamEvent,
} from '../domain/llm-provider.port';

// Um stream que já entregou (ou não) o primeiro evento
export interface StartedStream {
  first: IteratorResult<LlmStreamEvent>;
  rest: AsyncIterator<LlmStreamEvent>;
}

// Abre o stream e espera o primeiro evento. Até aqui nada chegou ao cliente,
// então uma falha ainda pode ser repetida ou ir para outro modelo
export const startStream = async (
  provider: LlmProvider,
  request: GenerateRequest,
): Promise<StartedStream> => {
  const rest = provider.stream(request)[Symbol.asyncIterator]();
  const first = await rest.next();
  return { first, rest };
};

// Entrega o primeiro evento e o restante. Depois do primeiro evento, uma falha vai
// direto para quem consome: repetir duplicaria o texto já entregue
export async function* resumeStream({
  first,
  rest,
}: StartedStream): AsyncIterable<LlmStreamEvent> {
  if (first.done) return;
  yield first.value;
  // yield* repassa também o return(): se o consumidor parar, o stream de dentro é fechado
  yield* { [Symbol.asyncIterator]: () => rest };
}

// Um cancelamento pedido por quem chamou não é falha do provedor: não se repete nem troca de modelo
export const wasCancelled = (request: GenerateRequest): boolean =>
  request.signal?.aborted ?? false;
