import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorResponse } from '../../shared/error-response';
import { StructuredOutputError } from '../domain/structured-output.error';

// O motivo técnico fica no log; o cliente recebe uma mensagem genérica
export const structuredOutputErrorResponse = (
  exception: StructuredOutputError,
  logger: Logger,
): ErrorResponse => {
  logger.warn(exception.message);
  return {
    statusCode: HttpStatus.BAD_GATEWAY,
    message: 'The AI model returned an invalid response. Please try again.',
  };
};

@Catch(StructuredOutputError)
export class StructuredOutputExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(StructuredOutputExceptionFilter.name);

  catch(exception: StructuredOutputError, host: ArgumentsHost) {
    const body = structuredOutputErrorResponse(exception, this.logger);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(body.statusCode)
      .json(body);
  }
}
