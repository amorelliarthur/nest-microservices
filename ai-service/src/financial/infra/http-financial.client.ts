import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Caller } from '../../shared/auth/caller';
import { formatZodIssues } from '../../shared/zod/format-zod-issues';
import type { FinancialClient } from '../domain/financial-client.port';
import { FinancialServiceError } from '../domain/financial-service.error';
import type {
  FinancialAccount,
  FinancialTransaction,
} from '../domain/financial.types';
import {
  accountResponseSchema,
  transactionResponseSchema,
} from './financial-response.schemas';

const DEFAULT_TIMEOUT_MS = 3000;
const timeoutSchema = z.coerce.number().int().positive();

// 429 e 5xx são temporários; os outros 4xx (como token expirado ou conta inexistente) não mudam com nova tentativa
const isTemporaryStatus = (status: number) => status === 429 || status >= 500;

@Injectable()
export class HttpFinancialClient implements FinancialClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService) {
    this.baseUrl = config.getOrThrow<string>('FINANCIAL_SERVER');
    // Fail fast: configuração inválida impede o serviço de subir, com mensagem clara
    const rawTimeout = config.get<string>('FINANCIAL_TIMEOUT_MS');
    const timeout = timeoutSchema.safeParse(rawTimeout ?? DEFAULT_TIMEOUT_MS);
    if (!timeout.success) {
      throw new Error(
        `Invalid FINANCIAL_TIMEOUT_MS "${rawTimeout}": expected a positive integer in milliseconds`,
      );
    }
    this.timeoutMs = timeout.data;
  }

  listAccounts(caller: Caller): Promise<FinancialAccount[]> {
    return this.get(
      `/accounts/user/${encodeURIComponent(caller.userId)}`,
      caller,
      z.array(accountResponseSchema),
    );
  }

  async listTransactions(
    caller: Caller,
    accountId: string,
  ): Promise<FinancialTransaction[]> {
    // accountId vem do modelo: codificar impede que ele altere o caminho da URL
    const transactions = await this.get(
      `/transactions/account/${encodeURIComponent(accountId)}`,
      caller,
      z.array(transactionResponseSchema),
    );
    // Pendentes ainda podem falhar e as que falharam não movimentaram dinheiro:
    // só as concluídas entram no extrato e nos totais do assistente
    return transactions
      .filter((transaction) => transaction.status === 'COMPLETED')
      .map((transaction) => ({
        id: transaction.id,
        accountId: transaction.accountId,
        type: transaction.type,
        amount: transaction.amount,
        description: transaction.description,
        createdAt: transaction.createdAt,
      }));
  }

  private async get<T>(
    path: string,
    caller: Caller,
    schema: z.ZodType<T>,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        // The financial service reads the identity only from this signed token
        headers: { 'x-internal-token': caller.internalToken },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // Rede ou timeout: temporário
      throw new FinancialServiceError(
        error instanceof Error ? error.message : 'request failed',
        true,
      );
    }

    if (!response.ok) {
      throw new FinancialServiceError(
        `HTTP ${response.status}`,
        isTemporaryStatus(response.status),
      );
    }

    const result = schema.safeParse(await response.json());
    if (!result.success) {
      throw new FinancialServiceError(
        `unexpected response: ${formatZodIssues(result.error).join('; ')}`,
      );
    }
    return result.data;
  }
}
