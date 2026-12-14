import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { ErrorResponse } from '../../shared/error-response';
import { AgentLoopLimitError } from '../domain/agent-loop-limit.error';

export const agentLoopLimitErrorResponse = (
  exception: AgentLoopLimitError,
  logger: Logger,
): ErrorResponse => {
  logger.warn(exception.message);
  return {
    statusCode: HttpStatus.BAD_GATEWAY,
    message: 'The assistant could not complete the answer. Please try again.',
  };
};

@Catch(AgentLoopLimitError)
export class AgentLoopLimitExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AgentLoopLimitExceptionFilter.name);

  catch(exception: AgentLoopLimitError, host: ArgumentsHost) {
    const body = agentLoopLimitErrorResponse(exception, this.logger);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(body.statusCode)
      .json(body);
  }
}
