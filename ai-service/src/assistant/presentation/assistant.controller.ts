import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserRateLimitGuard } from '../../rate-limit/presentation/user-rate-limit.guard';
import type { AuthenticatedUser } from '../../shared/auth/authenticated-user';
import { CurrentUser } from '../../shared/auth/current-user.decorator';
import { ZodValidationPipe } from '../../shared/pipes/zod-validation.pipe';
import { AskAssistantUseCase } from '../application/ask-assistant.use-case';
import type { AssistantStreamEvent } from '../application/ask-assistant.use-case';
import { askAssistantSchema } from './ask-assistant.schema';
import type { AskAssistantInput } from './ask-assistant.schema';
import { toStreamError } from './stream-error';

// Um evento SSE: o nome em "event" e o conteúdo em JSON numa única linha de "data"
const writeEvent = (res: Response, event: string, data: unknown) => {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

const toSse = (event: AssistantStreamEvent): [string, unknown] => {
  switch (event.type) {
    case 'tool':
      return ['tool', { name: event.name }];
    case 'text':
      return ['text', { text: event.text }];
    case 'reset':
      return ['reset', {}];
    case 'done':
      return [
        'done',
        {
          conversationId: event.conversationId,
          answer: event.answer,
          sources: event.sources,
          proposals: event.proposals,
          toolsUsed: event.toolsUsed,
        },
      ];
  }
};

@Controller('assistant')
export class AssistantController {
  private readonly logger = new Logger(AssistantController.name);

  constructor(private readonly askAssistant: AskAssistantUseCase) {}

  @Post('ask')
  @HttpCode(HttpStatus.OK)
  // Chama o LLM: conta no limite de requisições do usuário
  @UseGuards(UserRateLimitGuard)
  ask(
    @Body(new ZodValidationPipe(askAssistantSchema)) input: AskAssistantInput,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.askAssistant.execute(
      input.question,
      { userId: user.id, internalToken: user.internalToken },
      input.conversationId,
    );
  }

  // Mesma pergunta de POST /ask, com a resposta em Server-Sent Events.
  // Erros antes do primeiro evento (400, 401, 404, 429) saem como status HTTP normal
  @Post('ask/stream')
  @UseGuards(UserRateLimitGuard)
  async askStream(
    @Body(new ZodValidationPipe(askAssistantSchema)) input: AskAssistantInput,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const cancel = new AbortController();
    // Cliente desconectou antes do fim: cancela a chamada ao modelo e não grava a troca.
    // Registrado antes de qualquer espera, porque ele pode desconectar enquanto a conversa carrega
    res.on('close', () => {
      if (!res.writableFinished) cancel.abort();
    });
    const events = await this.askAssistant.stream(
      input.question,
      { userId: user.id, internalToken: user.internalToken },
      input.conversationId,
      cancel.signal,
    );
    // Desconectou durante a espera: nem começa a gerar a resposta
    if (cancel.signal.aborted) {
      res.end();
      return;
    }

    res.status(HttpStatus.OK).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Evita que um proxy (ex.: nginx) segure os eventos num buffer
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    try {
      for await (const event of events) {
        if (cancel.signal.aborted) break;
        writeEvent(res, ...toSse(event));
      }
    } catch (error) {
      if (!cancel.signal.aborted) {
        writeEvent(res, 'error', toStreamError(error, this.logger));
      }
    } finally {
      res.end();
    }
  }
}
