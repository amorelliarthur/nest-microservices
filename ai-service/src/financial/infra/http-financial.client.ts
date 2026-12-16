import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Caller } from '../../shared/auth/caller';
import type { Env } from '../../shared/config/env.schema';
import { formatZodIssues } from '../../shared/zod/format-zod-issues';
import type { FinancialClient } from '../domain/financial-client.port';
import { FinancialServiceError } from '../domain/financial-service.error';
import type {
  CreatedFinancialTransaction,
  FinancialAccount,
  FinancialTransaction,
  NewFinancialTransaction,
} from '../domain/financial.types';
import {
  accountResponseSchema,
  createdTransactionResponseSchema,
  transactionResponseSchema,
} from './financial-response.schemas';

// 429 e 5xx são temporários; os outros 4xx (como token expirado ou conta inexistente) não mudam com nova tentativa
const isTemporaryStatus = (status: number) => status === 429 || status >= 500;

@Injectable()
export class HttpFinancialClient implements FinancialClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config.getOrThrow('FINANCIAL_SERVER', { infer: true });
    this.timeoutMs = config.get('FINANCIAL_TIMEOUT_MS', { infer: true });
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
        targetAccountId: transaction.targetAccountId,
        createdAt: transaction.createdAt,
      }));
  }

  async createTransaction(
    caller: Caller,
    transaction: NewFinancialTransaction,
  ): Promise<CreatedFinancialTransaction> {
    try {
      return await this.request(
        '/transactions',
        caller,
        createdTransactionResponseSchema,
        { method: 'POST', body: transaction },
      );
    } catch (error) {
      // Criar não é idempotente: depois de um timeout ou 5xx, a transação pode ter sido
      // criada, e repetir a chamada poderia movimentar o dinheiro duas vezes
      if (error instanceof FinancialServiceError && error.retryable) {
        throw new FinancialServiceError(error.reason, false);
      }
      throw error;
    }
  }

  private get<T>(
    path: string,
    caller: Caller,
    schema: z.ZodType<T>,
  ): Promise<T> {
    return this.request(path, caller, schema);
  }

  private async request<T>(
    path: string,
    caller: Caller,
    schema: z.ZodType<T>,
    { method = 'GET', body }: { method?: 'GET' | 'POST'; body?: unknown } = {},
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        // The financial service reads the identity only from this signed token
        headers:
          body === undefined
            ? { 'x-internal-token': caller.internalToken }
            : {
                'x-internal-token': caller.internalToken,
                'Content-Type': 'application/json',
              },
        body: body === undefined ? undefined : JSON.stringify(body),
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
