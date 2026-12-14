import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRateLimitGuard } from '../../rate-limit/presentation/user-rate-limit.guard';
import { ZodValidationPipe } from '../../shared/pipes/zod-validation.pipe';
import { ClassifyTransactionUseCase } from '../application/classify-transaction.use-case';
import { classifyTransactionSchema } from './classify-transaction.schema';
import type { ClassifyTransactionInput } from './classify-transaction.schema';

@Controller('transactions')
export class TransactionsController {
  constructor(
    private readonly classifyTransaction: ClassifyTransactionUseCase,
  ) {}

  @Post('classify')
  @HttpCode(HttpStatus.OK)
  // Chama o LLM: conta no limite de requisições do usuário
  @UseGuards(UserRateLimitGuard)
  classify(
    @Body(new ZodValidationPipe(classifyTransactionSchema))
    input: ClassifyTransactionInput,
  ) {
    return this.classifyTransaction.execute(input.description);
  }
}
