import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorResponse } from '../../shared/error-response';
import { LlmProviderError } from '../domain/llm-provider.error';

// Detalhes do provedor ficam no log; o cliente só sabe se vale tentar de novo.
// Falha permanente exige ação (ex.: modelo ou chave inválidos); temporária é só acompanhada
export const llmProviderErrorResponse = (
  exception: LlmProviderError,
  logger: Logger,
): ErrorResponse => {
  if (exception.retryable) {
    logger.warn(exception.message);
    return {
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message:
        'The AI service is temporarily unavailable. Please try again shortly.',
    };
  }
  logger.error(exception.message);
  return {
    statusCode: HttpStatus.BAD_GATEWAY,
    message: 'The AI service could not process the request.',
  };
};

@Catch(LlmProviderError)
export class LlmProviderExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(LlmProviderExceptionFilter.name);

  catch(exception: LlmProviderError, host: ArgumentsHost) {
    const body = llmProviderErrorResponse(exception, this.logger);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(body.statusCode)
      .json(body);
  }
}
