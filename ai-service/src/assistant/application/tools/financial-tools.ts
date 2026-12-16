import { Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  endOfLocalDay,
  localDate,
  startOfLocalDay,
} from '../../../shared/zoned-date';
import type { FinancialDataService } from '../../../financial/application/financial-data.service';
import { AccountNotFoundError } from '../../../financial/domain/account-not-found.error';
import { FinancialServiceError } from '../../../financial/domain/financial-service.error';
import type { FinancialTransaction } from '../../../financial/domain/financial.types';
import type { TransactionCategorizer } from '../../../transactions/application/transaction-categorizer';
import type { TransactionCategory } from '../../../transactions/domain/transaction-category';
import { retryWithBackoff } from '../../../llm/application/retry-with-backoff';
import type { Sleep } from '../../../shared/sleep';
import { TooManyNewDescriptionsError } from '../../../transactions/domain/too-many-new-descriptions.error';
import { defineTool } from './tool';
import type { Tool } from './tool';
import { ToolError } from './tool.error';

export const MAX_TRANSACTIONS = 50;

const logger = new Logger('FinancialTools');

export interface ToolRetry {
  sleep: Sleep;
  random: () => number;
}

// Até 3 tentativas por etapa: 300ms e 600ms de espera, mais o jitter
const RETRY_OPTIONS = { maxAttempts: 3, baseDelayMs: 300 };

const isTemporaryFinancialError = (
  error: unknown,
): error is FinancialServiceError =>
  error instanceof FinancialServiceError && error.retryable;

// Repete a etapa em falhas temporárias do financial (só leitura, então repetir é seguro)
// e traduz erros do domínio financeiro em mensagens seguras para o modelo
export const safely = async <T>(
  operation: () => Promise<T>,
  retry: ToolRetry,
): Promise<T> => {
  try {
    return await retryWithBackoff(operation, RETRY_OPTIONS, {
      ...retry,
      logger,
      label: 'financial service call',
      isRetryable: isTemporaryFinancialError,
    });
  } catch (error) {
    if (error instanceof AccountNotFoundError) {
      throw new ToolError('Account not found');
    }
    if (error instanceof FinancialServiceError) {
      // o modelo recebe só a mensagem genérica; a causa real fica no log
      logger.error(error.message, error.stack);
      throw new ToolError('Financial service is unavailable. Try again later.');
    }
    throw error;
  }
};

// Soma em centavos (inteiros) para evitar erros de ponto flutuante
const sumInCents = (transactions: FinancialTransaction[]): number =>
  transactions.reduce((sum, t) => sum + Math.round(t.amount * 100), 0);

// Transferências não são gastos nem renda: o modelo recebe cada total separado.
// O financial grava a transferência recebida como DEPOSIT com a conta de origem em targetAccountId
const summarize = (transactions: FinancialTransaction[]) => {
  const total = (matches: (t: FinancialTransaction) => boolean) =>
    sumInCents(transactions.filter(matches));

  const depositsCents = total(
    (t) => t.type === 'DEPOSIT' && t.targetAccountId === null,
  );
  const transfersInCents = total(
    (t) => t.type === 'DEPOSIT' && t.targetAccountId !== null,
  );
  const spentCents = total((t) => t.type === 'WITHDRAWAL');
  const transfersOutCents = total((t) => t.type === 'TRANSFER');

  return {
    count: transactions.length,
    totalDeposits: depositsCents / 100,
    totalTransfersIn: transfersInCents / 100,
    totalSpent: spentCents / 100,
    totalTransfersOut: transfersOutCents / 100,
    net:
      (depositsCents + transfersInCents - spentCents - transfersOutCents) / 100,
  };
};

// Total de gastos por categoria, em centavos; maior total primeiro.
// Cada gasto entra em exatamente uma categoria, então a soma fecha com o totalSpent
const totalsByCategory = (
  spending: FinancialTransaction[],
  categoryOf: (t: FinancialTransaction) => TransactionCategory,
) => {
  const totals = new Map<
    TransactionCategory,
    { cents: number; count: number }
  >();
  for (const t of spending) {
    const category = categoryOf(t);
    const current = totals.get(category) ?? { cents: 0, count: 0 };
    totals.set(category, {
      cents: current.cents + Math.round(t.amount * 100),
      count: current.count + 1,
    });
  }

  return [...totals.entries()]
    .sort(([, a], [, b]) => b.cents - a.cents)
    .map(([category, { cents, count }]) => ({
      category,
      total: cents / 100,
      count,
    }));
};

// Um dia que não existe no fuso (pulado ao mudar de lado da linha de data) volta ao modelo como erro
const localPeriod = (
  from: string | undefined,
  to: string | undefined,
  timeZone: string,
) => {
  try {
    return {
      from: from ? startOfLocalDay(from, timeZone) : undefined,
      to: to ? endOfLocalDay(to, timeZone) : undefined,
    };
  } catch (error) {
    if (error instanceof RangeError) {
      throw new ToolError(`Invalid period: ${error.message}`);
    }
    throw error;
  }
};

const accountIdField = z
  .string()
  .min(1)
  .describe('Account id returned by list_accounts');

export const createFinancialTools = (
  financialData: FinancialDataService,
  categorizer: Pick<TransactionCategorizer, 'categorize'>,
  retry: ToolRetry,
  // Periods and dates are local days of the users' time zone
  timeZone: string,
): Tool[] => {
  const withRetry = <T>(operation: () => Promise<T>) =>
    safely(operation, retry);

  // A categoria é um complemento: se falhar, a lista de transações continua disponível
  const categorizeSpending = async (
    userId: string,
    spending: FinancialTransaction[],
  ) => {
    try {
      return await categorizer.categorize(
        userId,
        spending.map((t) => t.description ?? ''),
      );
    } catch (error) {
      // Limite de custo, não falha: as próximas chamadas continuam a classificação
      if (error instanceof TooManyNewDescriptionsError) {
        logger.warn(`Categories unavailable for now: ${error.message}`);
        return null;
      }
      const cause = error instanceof Error ? error : new Error(String(error));
      logger.error(
        `Could not categorize transactions: ${cause.message}`,
        cause.stack,
      );
      return null;
    }
  };

  return [
    defineTool({
      name: 'list_accounts',
      description:
        'Lists the bank accounts of the current user, with type and current balance.',
      schema: z.object({}),
      execute: (_args, { caller }) =>
        withRetry(() => financialData.listAccounts(caller)),
    }),

    defineTool({
      name: 'get_balance',
      description:
        'Returns the current balance of one account of the current user.',
      schema: z.object({ accountId: accountIdField }),
      execute: ({ accountId }, { caller }) =>
        withRetry(async () => {
          const account = await financialData.getAccount(caller, accountId);
          return {
            accountId: account.id,
            type: account.type,
            balance: account.balance,
          };
        }),
    }),

    defineTool({
      name: 'list_transactions',
      description:
        'Lists transactions of one account of the current user, optionally filtered by period and type. ' +
        'The result includes a summary with totals already calculated: always use these totals instead of adding values yourself. ' +
        'totalSpent is the money spent (purchases, payments, withdrawals). ' +
        'totalDeposits is money deposited into the account. ' +
        "totalTransfersIn is money received from another account (possibly the user's own) and is NOT income; report it separately. " +
        'totalTransfersOut is money transferred to other accounts and is NOT spending; report it separately. ' +
        'spendingByCategory splits totalSpent by category and already includes every withdrawal; it is null when categories are unavailable.',
      schema: z.object({
        accountId: accountIdField,
        from: z.iso
          .date()
          .optional()
          .describe('Start date (YYYY-MM-DD), inclusive'),
        to: z.iso
          .date()
          .optional()
          .describe('End date (YYYY-MM-DD), inclusive'),
        type: z
          .enum(['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'])
          .optional()
          .describe(
            'DEPOSIT = money in, including transfers received; WITHDRAWAL and TRANSFER = money out',
          ),
      }),
      execute: ({ accountId, from, to, type }, { caller }) =>
        withRetry(async () => {
          // Dias locais do fuso dos usuários: "to" inclui o dia inteiro
          const period = localPeriod(from, to, timeZone);
          const transactions = await financialData.listTransactions(
            caller,
            accountId,
            { ...period, type },
          );

          // Ordena aqui em vez de confiar na ordem do financial-service
          const sorted = [...transactions].sort(
            (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
          );

          // Todos os gastos do período, não só os exibidos: os totais por categoria cobrem tudo
          const spending = sorted.filter((t) => t.type === 'WITHDRAWAL');
          const categories = await categorizeSpending(caller.userId, spending);
          const categoryOf = (t: FinancialTransaction) =>
            categories?.get(t.description ?? '') ?? 'outros';

          return {
            summary: summarize(sorted),
            spendingByCategory: categories
              ? totalsByCategory(spending, categoryOf)
              : null,
            // Limita o volume enviado ao modelo (tokens e custo)
            transactions: sorted.slice(0, MAX_TRANSACTIONS).map((t) => ({
              date: localDate(t.createdAt, timeZone),
              type: t.type,
              amount: t.amount,
              description: t.description,
              ...(categories && t.type === 'WITHDRAWAL'
                ? { category: categoryOf(t) }
                : {}),
            })),
            truncated: sorted.length > MAX_TRANSACTIONS,
          };
        }),
    }),
  ];
};
