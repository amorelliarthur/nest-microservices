import { testConfig } from '../../shared/config/testing/test-config';
import { FinancialServiceError } from '../domain/financial-service.error';
import { HttpFinancialClient } from './http-financial.client';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const caller = { userId: 'user-1', internalToken: 'internal-token-1' };

const makeSut = () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  const client = new HttpFinancialClient(
    testConfig({
      FINANCIAL_SERVER: 'http://financial.test',
      FINANCIAL_TIMEOUT_MS: '3000',
    }),
  );
  return { client, fetchMock };
};

describe('HttpFinancialClient', () => {
  afterEach(() => jest.restoreAllMocks());

  it('requests the accounts forwarding the internal token with a timeout and converts decimals', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: 'acc-1',
          userId: 'user-1',
          type: 'CHECKING',
          balance: '150.50',
          active: true,
        },
      ]),
    );

    await expect(client.listAccounts(caller)).resolves.toEqual([
      { id: 'acc-1', type: 'CHECKING', balance: 150.5 },
    ]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://financial.test/accounts/user/user-1');
    expect(init?.headers).toEqual({ 'x-internal-token': 'internal-token-1' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('parses transactions converting amount and createdAt', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: 't1',
          accountId: 'acc-1',
          type: 'WITHDRAWAL',
          amount: '42.90',
          description: null,
          status: 'COMPLETED',
          targetAccountId: null,
          createdAt: '2026-10-15T10:00:00.000Z',
        },
      ]),
    );

    await expect(client.listTransactions(caller, 'acc-1')).resolves.toEqual([
      {
        id: 't1',
        accountId: 'acc-1',
        type: 'WITHDRAWAL',
        amount: 42.9,
        description: null,
        targetAccountId: null,
        createdAt: new Date('2026-10-15T10:00:00.000Z'),
      },
    ]);
  });

  // The financial records a received transfer as a DEPOSIT whose targetAccountId is the source account
  it('keeps targetAccountId, which marks a received transfer', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: 't1',
          accountId: 'acc-2',
          type: 'DEPOSIT',
          amount: '300.00',
          description: 'Transferência recebida de acc-1',
          status: 'COMPLETED',
          targetAccountId: 'acc-1',
          createdAt: '2026-10-15T10:00:00.000Z',
        },
      ]),
    );

    const [transaction] = await client.listTransactions(caller, 'acc-2');

    expect(transaction.targetAccountId).toBe('acc-1');
  });

  it('returns only completed transactions, dropping pending and failed ones', async () => {
    const { client, fetchMock } = makeSut();
    const transaction = (id: string, status: string) => ({
      id,
      accountId: 'acc-1',
      type: 'WITHDRAWAL',
      amount: '10.00',
      description: null,
      status,
      targetAccountId: null,
      createdAt: '2026-10-15T10:00:00.000Z',
    });
    fetchMock.mockResolvedValue(
      jsonResponse([
        transaction('pending', 'PENDING'),
        transaction('completed', 'COMPLETED'),
        transaction('failed', 'FAILED'),
      ]),
    );

    const result = await client.listTransactions(caller, 'acc-1');

    expect(result.map((t) => t.id)).toEqual(['completed']);
    expect(result[0]).not.toHaveProperty('status');
  });

  it('throws FinancialServiceError when a transaction has an unknown status', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: 't1',
          accountId: 'acc-1',
          type: 'DEPOSIT',
          amount: '10.00',
          description: null,
          status: 'REVERSED',
          targetAccountId: null,
          createdAt: '2026-10-15T10:00:00.000Z',
        },
      ]),
    );

    await expect(client.listTransactions(caller, 'acc-1')).rejects.toThrow(
      FinancialServiceError,
    );
  });

  it('forwards the internal token, and never x-user-*, when listing transactions', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(jsonResponse([]));

    await client.listTransactions(caller, 'acc-1');

    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({
      'x-internal-token': 'internal-token-1',
    });
  });

  it('encodes the account id in the path', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(jsonResponse([]));

    await client.listTransactions(caller, '../accounts/x');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://financial.test/transactions/account/..%2Faccounts%2Fx',
    );
  });

  it('throws FinancialServiceError on a non-2xx response', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(jsonResponse({ message: 'boom' }, 500));

    await expect(client.listAccounts(caller)).rejects.toThrow(
      FinancialServiceError,
    );
  });

  it('throws FinancialServiceError when the response has an unexpected shape', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(jsonResponse([{ id: 'acc-1' }]));

    await expect(client.listAccounts(caller)).rejects.toThrow(
      FinancialServiceError,
    );
  });

  it('throws FinancialServiceError when the request fails or times out', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockRejectedValue(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    );

    await expect(client.listAccounts(caller)).rejects.toThrow(
      FinancialServiceError,
    );
  });

  it.each([429, 500, 502, 503, 504])(
    'marks HTTP %i as a temporary failure',
    async (status) => {
      const { client, fetchMock } = makeSut();
      fetchMock.mockResolvedValue(jsonResponse({ message: 'boom' }, status));

      await expect(client.listAccounts(caller)).rejects.toMatchObject({
        retryable: true,
      });
    },
  );

  it.each([400, 401, 403, 404])(
    'marks HTTP %i as a permanent failure',
    async (status) => {
      const { client, fetchMock } = makeSut();
      fetchMock.mockResolvedValue(jsonResponse({ message: 'no' }, status));

      await expect(client.listAccounts(caller)).rejects.toMatchObject({
        retryable: false,
      });
    },
  );

  it('marks network failures and timeouts as temporary', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(client.listAccounts(caller)).rejects.toMatchObject({
      retryable: true,
    });
  });

  it('marks a response with an unexpected shape as permanent', async () => {
    const { client, fetchMock } = makeSut();
    fetchMock.mockResolvedValue(jsonResponse([{ id: 'acc-1' }]));

    await expect(client.listAccounts(caller)).rejects.toMatchObject({
      retryable: false,
    });
  });

  describe('createTransaction', () => {
    const transfer = {
      accountId: 'acc-1',
      type: 'TRANSFER' as const,
      amount: 300,
      description: 'Reserva mensal',
      targetAccountId: 'acc-2',
    };

    it('posts the transaction as JSON forwarding the internal token', async () => {
      const { client, fetchMock } = makeSut();
      fetchMock.mockResolvedValue(
        jsonResponse(
          { transactionId: 'tx-1', jobId: '7', status: 'PENDING' },
          201,
        ),
      );

      await expect(client.createTransaction(caller, transfer)).resolves.toEqual(
        { transactionId: 'tx-1', status: 'PENDING' },
      );

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('http://financial.test/transactions');
      expect(init?.method).toBe('POST');
      expect(init?.headers).toEqual({
        'x-internal-token': 'internal-token-1',
        'Content-Type': 'application/json',
      });
      expect(JSON.parse(init?.body as string)).toEqual(transfer);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('never marks a failure as retryable: the transaction may have been created', async () => {
      const { client, fetchMock } = makeSut();
      fetchMock.mockRejectedValue(
        new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      );

      await expect(
        client.createTransaction(caller, transfer),
      ).rejects.toMatchObject({ retryable: false });

      fetchMock.mockResolvedValue(jsonResponse({ message: 'boom' }, 503));
      await expect(
        client.createTransaction(caller, transfer),
      ).rejects.toMatchObject({ retryable: false });
    });

    it('rejects an unexpected response', async () => {
      const { client, fetchMock } = makeSut();
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }, 201));

      await expect(client.createTransaction(caller, transfer)).rejects.toThrow(
        FinancialServiceError,
      );
    });
  });
});
