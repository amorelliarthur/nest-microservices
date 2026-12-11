import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { ProposalDraft } from '../src/assistant/domain/transaction-proposal';
import { FakeTransactionProposalRepository } from '../src/assistant/testing/fake-transaction-proposal.repository';
import { FinancialServiceError } from '../src/financial/domain/financial-service.error';
import { FakeFinancialClient } from '../src/financial/testing/fake-financial.client';
import { createTestApp } from './support/create-test-app';

const transfer: ProposalDraft = {
  accountId: 'acc-1',
  type: 'TRANSFER',
  amountCents: 30000,
  description: null,
  targetAccountId: 'acc-2',
};

describe('POST /assistant/proposals/:id/(confirm|reject) (e2e)', () => {
  let app: INestApplication<App>;
  let authHeaders: (userId: string) => Record<string, string>;
  let financial: FakeFinancialClient;
  let proposals: FakeTransactionProposalRepository;

  beforeEach(async () => {
    financial = new FakeFinancialClient({
      'user-1': [
        { id: 'acc-1', type: 'CHECKING', balance: 1000 },
        { id: 'acc-2', type: 'SAVINGS', balance: 0 },
      ],
    });
    proposals = new FakeTransactionProposalRepository();
    ({ app, authHeaders } = await createTestApp({ financial, proposals }));
  });

  afterEach(async () => {
    await app?.close();
  });

  it('executes the proposal once, forwarding the internal token of the request', async () => {
    const { id } = await proposals.create('user-1', transfer, 600);
    const headers = authHeaders('user-1');

    const response = await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(headers)
      .expect(200);

    expect(response.body).toEqual({
      proposalId: id,
      status: 'EXECUTED',
      transactionId: 'tx-1',
    });
    expect(financial.createdTransactions).toEqual([
      {
        accountId: 'acc-1',
        type: 'TRANSFER',
        amount: 300,
        targetAccountId: 'acc-2',
      },
    ]);
    expect(financial.callers.at(-1)).toEqual({
      userId: 'user-1',
      internalToken: headers['x-internal-token'],
    });

    const again = await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(headers)
      .expect(409);
    expect(again.body).toEqual({
      statusCode: 409,
      message: 'This proposal can no longer be executed.',
    });
    expect(financial.createdTransactions).toHaveLength(1);
  });

  it('returns 404 for a proposal of another user, without executing it', async () => {
    const { id } = await proposals.create('user-2', transfer, 600);

    const response = await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(authHeaders('user-1'))
      .expect(404);

    expect(response.body).toEqual({
      statusCode: 404,
      message: 'Proposal not found',
    });
    expect(financial.createdTransactions).toEqual([]);
  });

  it('rejects a proposal, which then cannot be executed', async () => {
    const { id } = await proposals.create('user-1', transfer, 600);
    const headers = authHeaders('user-1');

    await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/reject`)
      .set(headers)
      .expect(200)
      .expect({ proposalId: id, status: 'REJECTED' });

    await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(headers)
      .expect(409);
    expect(financial.createdTransactions).toEqual([]);
  });

  it('returns 502 without details when the financial service fails to create the transaction', async () => {
    const { id } = await proposals.create('user-1', transfer, 600);
    financial.createError = new FinancialServiceError('HTTP 503 from upstream');

    const response = await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(authHeaders('user-1'))
      .expect(502);

    expect(response.body).toEqual({
      statusCode: 502,
      message:
        'The transaction could not be confirmed. Check your statement before trying again.',
    });
  });

  it('returns 503 when the accounts cannot be checked, leaving the proposal pending', async () => {
    const { id } = await proposals.create('user-1', transfer, 600);
    jest
      .spyOn(financial, 'listAccounts')
      .mockRejectedValue(new FinancialServiceError('timeout', true));

    const response = await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .set(authHeaders('user-1'))
      .expect(503);

    expect(response.body).toEqual({
      statusCode: 503,
      message:
        'The financial service is temporarily unavailable. Please try again shortly.',
    });
    expect((await proposals.find('user-1', id))?.status).toBe('PENDING');
  });

  it('returns 401 without the internal token', async () => {
    const { id } = await proposals.create('user-1', transfer, 600);

    await request(app.getHttpServer())
      .post(`/assistant/proposals/${id}/confirm`)
      .expect(401);
    expect(financial.createdTransactions).toEqual([]);
  });
});
