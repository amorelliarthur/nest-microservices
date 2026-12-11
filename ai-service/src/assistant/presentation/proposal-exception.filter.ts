import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { FinancialServiceError } from '../../financial/domain/financial-service.error';
import { ProposalExecutionError } from '../domain/proposal-execution.error';
import { ProposalNotFoundError } from '../domain/proposal-not-found.error';
import { ProposalUnavailableError } from '../domain/proposal-unavailable.error';

type ProposalFailure =
  | ProposalNotFoundError
  | ProposalUnavailableError
  | ProposalExecutionError
  | FinancialServiceError;

// Respostas genéricas: o cliente nunca recebe detalhes internos do financial
const responseFor = (
  exception: ProposalFailure,
): { status: HttpStatus; message: string } => {
  if (exception instanceof ProposalNotFoundError) {
    return { status: HttpStatus.NOT_FOUND, message: 'Proposal not found' };
  }
  if (exception instanceof ProposalUnavailableError) {
    return {
      status: HttpStatus.CONFLICT,
      message: 'This proposal can no longer be executed.',
    };
  }
  if (exception instanceof ProposalExecutionError) {
    // A transação pode ter sido criada: o usuário confere o extrato antes de pedir de novo
    return {
      status: HttpStatus.BAD_GATEWAY,
      message:
        'The transaction could not be confirmed. Check your statement before trying again.',
    };
  }
  return {
    status: HttpStatus.SERVICE_UNAVAILABLE,
    message:
      'The financial service is temporarily unavailable. Please try again shortly.',
  };
};

@Catch(
  ProposalNotFoundError,
  ProposalUnavailableError,
  ProposalExecutionError,
  FinancialServiceError,
)
export class ProposalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProposalExceptionFilter.name);

  catch(exception: ProposalFailure, host: ArgumentsHost) {
    // A falha na criação já foi registrada como ERROR no use case
    if (exception instanceof FinancialServiceError) {
      this.logger.warn(exception.message);
    }
    const { status, message } = responseFor(exception);
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(status)
      .json({ statusCode: status, message });
  }
}
