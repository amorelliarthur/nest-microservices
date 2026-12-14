import { HttpStatus, Logger } from '@nestjs/common';
import { LlmProviderError } from '../../llm/domain/llm-provider.error';
import { StructuredOutputError } from '../../llm/domain/structured-output.error';
import { AgentLoopLimitError } from '../domain/agent-loop-limit.error';

export interface StreamError {
  statusCode: number;
  message: string;
}

// Depois que o stream começa, o status HTTP já foi enviado (200): a falha vira um evento
// "error", com o mesmo status e a mesma mensagem genérica que os filtros usam em POST /assistant/ask.
// Os detalhes ficam só no log
export const toStreamError = (error: unknown, logger: Logger): StreamError => {
  if (error instanceof LlmProviderError) {
    if (error.retryable) {
      logger.warn(error.message);
      return {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message:
          'The AI service is temporarily unavailable. Please try again shortly.',
      };
    }
    logger.error(error.message);
    return {
      statusCode: HttpStatus.BAD_GATEWAY,
      message: 'The AI service could not process the request.',
    };
  }
  if (error instanceof StructuredOutputError) {
    logger.warn(error.message);
    return {
      statusCode: HttpStatus.BAD_GATEWAY,
      message: 'The AI model returned an invalid response. Please try again.',
    };
  }
  if (error instanceof AgentLoopLimitError) {
    logger.warn(error.message);
    return {
      statusCode: HttpStatus.BAD_GATEWAY,
      message: 'The assistant could not complete the answer. Please try again.',
    };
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
