import { Logger } from '@nestjs/common';
import { FinancialDataService } from '../../../financial/application/financial-data.service';
import type { FinancialClient } from '../../../financial/domain/financial-client.port';
import { FinancialServiceError } from '../../../financial/domain/financial-service.error';
import type {
  FinancialTransaction,
  FinancialTransactionType,
} from '../../../financial/domain/financial.types';
import { FakeFinancialClient } from '../../../financial/testing/fake-financial.client';
import type { TransactionCategory } from '../../../transactions/domain/transaction-category';
import { TooManyNewDescriptionsError } from '../../../transactions/domain/too-many-new-descriptions.error';
import type { TransactionCategorizer } from '../../../transactions/application/transaction-categorizer';
import { createFinancialTools, MAX_TRANSACTIONS } from './financial-tools';
import { ToolRegistry } from './tool-registry';
import type { ToolResult } from './tool-registry';

interface TransactionsOutput {
  summary: {
    count: number;
    totalDeposits: number;
    totalTransfersIn: number;
    totalSpent: number;
    totalTransfersOut: number;
    net: number;
  };
  spendingByCategory:
    { category: TransactionCategory; total: number; count: number }[] | null;
  transactions: {
    date: string;
    type: FinancialTransactionType;
    amount: number;
    description: string | null;
    category?: TransactionCategory;
  }[];
  truncated: boolean;
}

type Categorizer = Pick<TransactionCategorizer, 'categorize'>;

// Categorias fixas por descrição: os testes da tool não dependem do LLM
const categorizerWith = (
  categories: Record<string, TransactionCategory> = {},
): Categorizer & { calls: string[][]; users: string[] } => {
  const calls: string[][] = [];
  const users: string[] = [];
  return {
    calls,
    users,
    categorize: (userId, descriptions) => {
      users.push(userId);
      calls.push(descriptions);
      return Promise.resolve(
        new Map(
          descriptions.map((d) => [d, categories[d] ?? 'outros'] as const),
        ),
      );
    },
  };
};

// A descrição carrega o id, para identificarmos cada transação no resultado
const tx = (
  id: string,
  type: FinancialTransactionType,
  amount: number,
  createdAt: string,
): FinancialTransaction => ({
  id,
  accountId: 'acc-1',
  type,
  amount,
  description: id,
  targetAccountId: null,
  createdAt: new Date(createdAt),
});

const caller = { userId: 'user-1', internalToken: 'internal-token-1' };

const noWait = () => Promise.resolve();

const makeSut = (
  client: FinancialClient,
  categorizer: Categorizer = categorizerWith(),
  sleep: (ms: number) => Promise<void> = noWait,
  // UTC keeps the day boundaries of the fixtures above readable
  timeZone = 'UTC',
) =>
  new ToolRegistry(
    createFinancialTools(
      new FinancialDataService(client),
      categorizer,
      { sleep, random: () => 0 },
      timeZone,
    ),
  );

// Falha nas primeiras chamadas de listAccounts e depois devolve a conta
const flakyClient = (failures: FinancialServiceError[]) => {
  const fake = new FakeFinancialClient({
    'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 10 }],
  });
  let calls = 0;
  const client: FinancialClient = {
    listAccounts: (c) => {
      calls++;
      const failure = failures.shift();
      return failure ? Promise.reject(failure) : fake.listAccounts(c);
    },
    listTransactions: (c, id) => fake.listTransactions(c, id),
    createTransaction: (c, t) => fake.createTransaction(c, t),
  };
  return { client, calls: () => calls };
};

const withTransactions = (transactions: FinancialTransaction[]) =>
  new FakeFinancialClient(
    { 'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 0 }] },
    { 'acc-1': transactions },
  );

const run = (
  registry: ToolRegistry,
  name: string,
  args: Record<string, unknown> = {},
) => registry.execute({ id: 'call-1', name, arguments: args }, { caller });

const outputOf = (result: ToolResult): TransactionsOutput => {
  if (!result.ok) throw new Error(result.error);
  return result.output as TransactionsOutput;
};

const october = new FakeFinancialClient(
  {
    'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 1500.5 }],
    'user-2': [{ id: 'acc-2', type: 'CHECKING', balance: 99 }],
  },
  {
    'acc-1': [
      tx('t1', 'DEPOSIT', 1000.1, '2026-09-30T12:00:00Z'),
      tx('t2', 'WITHDRAWAL', 0.1, '2026-10-01T00:00:00Z'),
      tx('t3', 'WITHDRAWAL', 0.2, '2026-10-31T23:30:00Z'),
      tx('t4', 'DEPOSIT', 500, '2026-10-15T10:00:00Z'),
      tx('t5', 'TRANSFER', 99.99, '2026-11-01T00:00:00Z'),
    ],
  },
);

describe('financial tools', () => {
  it('list_accounts returns the accounts of the user in the context', async () => {
    await expect(run(makeSut(october), 'list_accounts')).resolves.toEqual({
      ok: true,
      output: [{ id: 'acc-1', type: 'CHECKING', balance: 1500.5 }],
    });
  });

  it('get_balance returns the balance of an own account', async () => {
    await expect(
      run(makeSut(october), 'get_balance', { accountId: 'acc-1' }),
    ).resolves.toEqual({
      ok: true,
      output: { accountId: 'acc-1', type: 'CHECKING', balance: 1500.5 },
    });
  });

  it('get_balance hides accounts of other users', async () => {
    await expect(
      run(makeSut(october), 'get_balance', { accountId: 'acc-2' }),
    ).resolves.toEqual({ ok: false, error: 'Account not found' });
  });

  // The case of issue #15: 22h on the last day of the month in Brasília is already the next month in UTC
  it('list_transactions uses the local days of the time zone', async () => {
    const client = new FakeFinancialClient(
      { 'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 0 }] },
      {
        'acc-1': [
          // 23h on September 30 in Brasília
          tx('t1', 'WITHDRAWAL', 10, '2026-10-01T02:00:00Z'),
          // midnight of October 1 in Brasília
          tx('t2', 'WITHDRAWAL', 20, '2026-10-01T03:00:00Z'),
          // 22h on October 31 in Brasília
          tx('t3', 'WITHDRAWAL', 30, '2026-11-01T01:00:00Z'),
          // midnight of November 1 in Brasília
          tx('t4', 'WITHDRAWAL', 40, '2026-11-01T03:00:00Z'),
        ],
      },
    );

    const output = outputOf(
      await run(
        makeSut(client, categorizerWith(), noWait, 'America/Sao_Paulo'),
        'list_transactions',
        { accountId: 'acc-1', from: '2026-10-01', to: '2026-10-31' },
      ),
    );

    expect(output.transactions.map((t) => [t.description, t.date])).toEqual([
      ['t3', '2026-10-31'],
      ['t2', '2026-10-01'],
    ]);
    expect(output.summary.totalSpent).toBe(50);
  });

  it('list_transactions accepts far dates meaning "since ever"', async () => {
    const output = outputOf(
      await run(makeSut(october), 'list_transactions', {
        accountId: 'acc-1',
        from: '0001-01-01',
        to: '9999-12-31',
      }),
    );

    expect(output.summary.count).toBe(5);
  });

  it('list_transactions refuses a day that does not exist in the time zone', async () => {
    await expect(
      run(
        makeSut(october, categorizerWith(), noWait, 'Pacific/Apia'),
        'list_transactions',
        { accountId: 'acc-1', from: '2011-12-30', to: '2011-12-31' },
      ),
    ).resolves.toEqual({
      ok: false,
      error:
        'Invalid period: 2011-12-30 does not exist in the Pacific/Apia time zone',
    });
  });

  it('list_transactions includes the whole last day of the period', async () => {
    const output = outputOf(
      await run(makeSut(october), 'list_transactions', {
        accountId: 'acc-1',
        from: '2026-10-01',
        to: '2026-10-31',
      }),
    );

    expect(output.transactions.map((t) => t.description)).toEqual([
      't3',
      't4',
      't2',
    ]);
  });

  it('list_transactions computes the totals in code, in cents', async () => {
    const output = outputOf(
      await run(makeSut(october), 'list_transactions', {
        accountId: 'acc-1',
        from: '2026-10-01',
        to: '2026-10-31',
      }),
    );

    expect(output.summary).toEqual({
      count: 3,
      totalDeposits: 500,
      totalTransfersIn: 0,
      totalSpent: 0.3,
      totalTransfersOut: 0,
      net: 499.7,
    });
  });

  it('list_transactions separates transfers from spending', async () => {
    const client = new FakeFinancialClient(
      { 'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 0 }] },
      {
        'acc-1': [
          tx('t1', 'DEPOSIT', 1000, '2026-10-01T10:00:00Z'),
          tx('t2', 'WITHDRAWAL', 312.45, '2026-10-02T10:00:00Z'),
          tx('t3', 'TRANSFER', 500, '2026-10-03T10:00:00Z'),
        ],
      },
    );

    const output = outputOf(
      await run(makeSut(client), 'list_transactions', { accountId: 'acc-1' }),
    );

    expect(output.summary).toEqual({
      count: 3,
      totalDeposits: 1000,
      totalTransfersIn: 0,
      totalSpent: 312.45,
      totalTransfersOut: 500,
      net: 187.55,
    });
  });

  it('list_transactions separates received transfers from deposits', async () => {
    const client = new FakeFinancialClient(
      { 'user-1': [{ id: 'acc-2', type: 'SAVINGS', balance: 0 }] },
      {
        'acc-2': [
          {
            ...tx('t1', 'DEPOSIT', 1000, '2026-10-01T10:00:00Z'),
            accountId: 'acc-2',
          },
          // The financial records the receiving side of a transfer as a DEPOSIT
          // whose targetAccountId is the source account
          {
            ...tx('t2', 'DEPOSIT', 300, '2026-10-02T10:00:00Z'),
            accountId: 'acc-2',
            targetAccountId: 'acc-1',
          },
        ],
      },
    );

    const output = outputOf(
      await run(makeSut(client), 'list_transactions', { accountId: 'acc-2' }),
    );

    expect(output.summary).toEqual({
      count: 2,
      totalDeposits: 1000,
      totalTransfersIn: 300,
      totalSpent: 0,
      totalTransfersOut: 0,
      net: 1300,
    });
  });

  it('list_transactions returns the most recent first and truncates, summarizing all', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      tx(
        `t${i}`,
        'WITHDRAWAL',
        1,
        new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(),
      ),
    );
    const client = new FakeFinancialClient(
      { 'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 0 }] },
      { 'acc-1': many },
    );

    const output = outputOf(
      await run(makeSut(client), 'list_transactions', { accountId: 'acc-1' }),
    );

    expect(output.transactions).toHaveLength(MAX_TRANSACTIONS);
    expect(output.transactions[0].description).toBe('t59');
    expect(output.truncated).toBe(true);
    expect(output.summary.count).toBe(60);
  });

  it('list_transactions adds the category to spending only', async () => {
    const client = withTransactions([
      tx('salario', 'DEPOSIT', 3000, '2026-10-01T10:00:00Z'),
      tx('academia', 'WITHDRAWAL', 120, '2026-10-02T10:00:00Z'),
      tx('reserva', 'TRANSFER', 500, '2026-10-03T10:00:00Z'),
    ]);
    const categorizer = categorizerWith({ academia: 'saude' });

    const output = outputOf(
      await run(makeSut(client, categorizer), 'list_transactions', {
        accountId: 'acc-1',
      }),
    );

    expect(categorizer.calls).toEqual([['academia']]);
    // O usuário da requisição autenticada, nunca um valor vindo do modelo
    expect(categorizer.users).toEqual(['user-1']);
    expect(output.transactions).toEqual([
      expect.not.objectContaining({ category: expect.anything() }),
      { ...output.transactions[1], category: 'saude' },
      expect.not.objectContaining({ category: expect.anything() }),
    ]);
  });

  it('list_transactions totals spending by category in cents, so no amount is left out', async () => {
    const client = withTransactions([
      tx('mercado', 'WITHDRAWAL', 0.1, '2026-10-01T10:00:00Z'),
      tx('padaria', 'WITHDRAWAL', 0.2, '2026-10-02T10:00:00Z'),
      tx('cinema', 'WITHDRAWAL', 45, '2026-10-03T10:00:00Z'),
      tx('chiclete', 'WITHDRAWAL', 1, '2026-10-04T10:00:00Z'),
    ]);
    const categorizer = categorizerWith({
      mercado: 'alimentacao',
      padaria: 'alimentacao',
      cinema: 'lazer',
    });

    const output = outputOf(
      await run(makeSut(client, categorizer), 'list_transactions', {
        accountId: 'acc-1',
      }),
    );

    // Maior total primeiro; a soma das categorias fecha com o totalSpent
    expect(output.spendingByCategory).toEqual([
      { category: 'lazer', total: 45, count: 1 },
      { category: 'outros', total: 1, count: 1 },
      { category: 'alimentacao', total: 0.3, count: 2 },
    ]);
    expect(output.summary.totalSpent).toBe(46.3);
  });

  it('list_transactions categorizes all spending of the period, not only the transactions shown', async () => {
    const many = Array.from({ length: MAX_TRANSACTIONS + 10 }, (_, i) =>
      tx(
        `loja-${i}`,
        'WITHDRAWAL',
        1,
        new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(),
      ),
    );
    const categorizer = categorizerWith();

    const output = outputOf(
      await run(
        makeSut(withTransactions(many), categorizer),
        'list_transactions',
        {
          accountId: 'acc-1',
        },
      ),
    );

    expect(categorizer.calls[0]).toHaveLength(MAX_TRANSACTIONS + 10);
    expect(output.spendingByCategory).toEqual([
      {
        category: 'outros',
        total: MAX_TRANSACTIONS + 10,
        count: MAX_TRANSACTIONS + 10,
      },
    ]);
  });

  it('list_transactions puts spending without description in "outros"', async () => {
    const noDescription = {
      ...tx('x', 'WITHDRAWAL', 10, '2026-10-01T10:00:00Z'),
      description: null,
    };
    const categorizer = categorizerWith();

    const output = outputOf(
      await run(
        makeSut(withTransactions([noDescription]), categorizer),
        'list_transactions',
        {
          accountId: 'acc-1',
        },
      ),
    );

    expect(categorizer.calls).toEqual([['']]);
    expect(output.transactions[0].category).toBe('outros');
  });

  it('list_transactions still returns the transactions when categorization fails, and logs the cause', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const failure = new Error('database is down');
    const failing: Categorizer = {
      categorize: () => Promise.reject(failure),
    };

    const output = outputOf(
      await run(
        makeSut(
          withTransactions([
            tx('cinema', 'WITHDRAWAL', 45, '2026-10-03T10:00:00Z'),
          ]),
          failing,
        ),
        'list_transactions',
        { accountId: 'acc-1' },
      ),
    );

    expect(output.spendingByCategory).toBeNull();
    expect(output.transactions).toHaveLength(1);
    expect(output.transactions[0]).not.toHaveProperty('category');
    expect(output.summary.totalSpent).toBe(45);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('database is down'),
      failure.stack,
    );
    error.mockRestore();
  });

  it('list_transactions returns no categories and logs a warning when there are too many new descriptions', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const limited: Categorizer = {
      categorize: () => Promise.reject(new TooManyNewDescriptionsError(7)),
    };

    const output = outputOf(
      await run(
        makeSut(
          withTransactions([
            tx('cinema', 'WITHDRAWAL', 45, '2026-10-03T10:00:00Z'),
          ]),
          limited,
        ),
        'list_transactions',
        { accountId: 'acc-1' },
      ),
    );

    expect(output.spendingByCategory).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('7'));
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it('list_transactions rejects dates outside the YYYY-MM-DD format', async () => {
    const result = await run(makeSut(october), 'list_transactions', {
      accountId: 'acc-1',
      from: '01/10/2026',
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain('from');
  });

  it('reports the financial service as unavailable without leaking details', async () => {
    const failing: FinancialClient = {
      listAccounts: () => Promise.reject(new FinancialServiceError('HTTP 500')),
      listTransactions: () =>
        Promise.reject(new FinancialServiceError('HTTP 500')),
      createTransaction: () =>
        Promise.reject(new FinancialServiceError('HTTP 500')),
    };

    await expect(run(makeSut(failing), 'list_accounts')).resolves.toEqual({
      ok: false,
      error: 'Financial service is unavailable. Try again later.',
    });
  });

  it('logs the real cause of a financial service failure as an error', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const failure = new FinancialServiceError(
      'unexpected response: 0.status: Invalid option',
    );
    const failing: FinancialClient = {
      listAccounts: () => Promise.reject(failure),
      listTransactions: () => Promise.reject(failure),
      createTransaction: () => Promise.reject(failure),
    };

    await run(makeSut(failing), 'list_accounts');

    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('unexpected response: 0.status: Invalid option'),
      failure.stack,
    );
    error.mockRestore();
  });

  describe('retry of temporary financial service failures', () => {
    const temporary = () => new FinancialServiceError('HTTP 503', true);

    it('retries a temporary failure with exponential backoff and returns the data', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const sleep = jest.fn(noWait);
      const { client, calls } = flakyClient([temporary(), temporary()]);

      const result = await run(
        makeSut(client, categorizerWith(), sleep),
        'list_accounts',
      );

      expect(result).toEqual({
        ok: true,
        output: [{ id: 'acc-1', type: 'CHECKING', balance: 10 }],
      });
      expect(calls()).toBe(3);
      expect(sleep.mock.calls).toEqual([[300], [600]]);
      expect(warn).toHaveBeenCalledTimes(2);
      warn.mockRestore();
    });

    it('gives up after 3 attempts and logs the error once', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { client, calls } = flakyClient([
        temporary(),
        temporary(),
        temporary(),
        temporary(),
      ]);

      await expect(run(makeSut(client), 'list_accounts')).resolves.toEqual({
        ok: false,
        error: 'Financial service is unavailable. Try again later.',
      });
      expect(calls()).toBe(3);
      expect(error).toHaveBeenCalledTimes(1);
      warn.mockRestore();
      error.mockRestore();
    });

    it('does not retry a permanent failure', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { client, calls } = flakyClient([
        new FinancialServiceError('HTTP 401', false),
      ]);

      const result = await run(makeSut(client), 'list_accounts');

      expect(result.ok).toBe(false);
      expect(calls()).toBe(1);
      error.mockRestore();
    });

    it('does not retry when the account belongs to another user', async () => {
      const { client, calls } = flakyClient([]);

      await expect(
        run(makeSut(client), 'get_balance', { accountId: 'acc-9' }),
      ).resolves.toEqual({ ok: false, error: 'Account not found' });
      expect(calls()).toBe(1);
    });
  });
});
