import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { ConversationNotFoundError } from '../domain/conversation-not-found.error';

// Mesma resposta para conversa inexistente e de outro usuário: não revela quais ids existem
@Catch(ConversationNotFoundError)
export class ConversationNotFoundExceptionFilter implements ExceptionFilter {
  catch(_exception: ConversationNotFoundError, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(HttpStatus.NOT_FOUND)
      .json({
        statusCode: HttpStatus.NOT_FOUND,
        message: 'Conversation not found',
      });
  }
}
