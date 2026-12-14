import { HttpStatus, Logger } from '@nestjs/common';
import { LlmProviderError } from '../../llm/domain/llm-provider.error';
import { StructuredOutputError } from '../../llm/domain/structured-output.error';
import { llmProviderErrorResponse } from '../../llm/presentation/llm-provider-exception.filter';
import { structuredOutputErrorResponse } from '../../llm/presentation/structured-output-exception.filter';
import type { ErrorResponse } from '../../shared/error-response';
import { AgentLoopLimitError } from '../domain/agent-loop-limit.error';
import { agentLoopLimitErrorResponse } from './agent-loop-limit-exception.filter';

// Depois que o stream começa, o status HTTP já foi enviado (200): a falha vira um evento
// "error", com o mesmo status e a mesma mensagem genérica dos filtros de POST /assistant/ask,
// porque usa os mesmos mapeamentos. Os detalhes ficam só no log
export const toStreamError = (
  error: unknown,
  logger: Logger,
): ErrorResponse => {
  if (error instanceof LlmProviderError) {
    return llmProviderErrorResponse(error, logger);
  }
  if (error instanceof StructuredOutputError) {
    return structuredOutputErrorResponse(error, logger);
  }
  if (error instanceof AgentLoopLimitError) {
    return agentLoopLimitErrorResponse(error, logger);
  }
  logger.error(
    'Unexpected error while streaming the answer',
    error instanceof Error ? error.stack : String(error),
  );
  return {
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    message: 'Internal server error',
  };
};
