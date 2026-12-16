import { FinancialDataService } from '../../../financial/application/financial-data.service';
import { FakeFinancialClient } from '../../../financial/testing/fake-financial.client';
import type { TransactionProposal } from '../../domain/transaction-proposal';
import { FakeTransactionProposalRepository } from '../../testing/fake-transaction-proposal.repository';
import { createProposalTools, PROPOSAL_TTL_SECONDS } from './proposal-tools';
import { ToolRegistry } from './tool-registry';

const NOW = new Date('2026-10-20T12:00:00Z');

const caller = { userId: 'user-1', internalToken: 'internal-token-1' };

const makeSut = () => {
  const financial = new FakeFinancialClient({
    'user-1': [
      { id: 'acc-1', type: 'CHECKING', balance: 1000 },
      { id: 'acc-2', type: 'SAVINGS', balance: 0 },
    ],
    'user-2': [{ id: 'acc-9', type: 'CHECKING', balance: 50 }],
  });
  const proposals = new FakeTransactionProposalRepository(() => NOW);
  const registry = new ToolRegistry(
    createProposalTools(
      new FinancialDataService(financial),
      proposals,
      {
        sleep: () => Promise.resolve(),
        random: () => 0,
      },
      'America/Sao_Paulo',
    ),
  );
  const collected: TransactionProposal[] = [];
  const propose = (args: Record<string, unknown>) =>
    registry.execute(
      { id: 'call-1', name: 'propose_transaction', arguments: args },
      { caller, proposals: collected },
    );
  return { financial, proposals, collected, propose };
};

describe('propose_transaction', () => {
  it('stores a pending proposal without executing it and tells the model it needs approval', async () => {
    const { financial, proposals, collected, propose } = makeSut();

    const result = await propose({
      accountId: 'acc-1',
      type: 'TRANSFER',
      amount: 300.5,
      description: 'Reserva mensal',
      targetAccountId: 'acc-2',
    });

    const [stored] = proposals.all();
    expect(stored).toMatchObject({
      accountId: 'acc-1',
      type: 'TRANSFER',
      amountCents: 30050,
      description: 'Reserva mensal',
      targetAccountId: 'acc-2',
      status: 'PENDING',
      expiresAt: new Date(NOW.getTime() + PROPOSAL_TTL_SECONDS * 1000),
    });
    expect(result).toEqual({
      ok: true,
      output: {
        proposalId: stored.id,
        status: 'AWAITING_USER_APPROVAL',
        executed: false,
        type: 'TRANSFER',
        amount: 300.5,
        accountId: 'acc-1',
        targetAccountId: 'acc-2',
        description: 'Reserva mensal',
        // Local time of the users, like every date the model reads
        expiresAt: '2026-10-20T09:10:00-03:00',
      },
    });
    expect(collected).toEqual([stored]);
    expect(financial.createdTransactions).toEqual([]);
  });

  it('stores a deposit without description or target account', async () => {
    const { proposals, propose } = makeSut();

    await propose({ accountId: 'acc-1', type: 'DEPOSIT', amount: 10 });

    expect(proposals.all()[0]).toMatchObject({
      type: 'DEPOSIT',
      amountCents: 1000,
      description: null,
      targetAccountId: null,
    });
  });

  it('hides a source account of another user', async () => {
    const { proposals, propose } = makeSut();

    await expect(
      propose({ accountId: 'acc-9', type: 'WITHDRAWAL', amount: 10 }),
    ).resolves.toEqual({ ok: false, error: 'Account not found' });
    expect(proposals.all()).toEqual([]);
  });

  it('refuses a transfer to an account of another user', async () => {
    const { proposals, propose } = makeSut();

    await expect(
      propose({
        accountId: 'acc-1',
        type: 'TRANSFER',
        amount: 10,
        targetAccountId: 'acc-9',
      }),
    ).resolves.toEqual({ ok: false, error: 'Account not found' });
    expect(proposals.all()).toEqual([]);
  });

  it('refuses a transfer to the same account', async () => {
    const { proposals, propose } = makeSut();

    const result = await propose({
      accountId: 'acc-1',
      type: 'TRANSFER',
      amount: 10,
      targetAccountId: 'acc-1',
    });

    expect(result.ok).toBe(false);
    expect(proposals.all()).toEqual([]);
  });

  it.each([
    [{ accountId: 'acc-1', type: 'TRANSFER', amount: 10 }],
    [
      {
        accountId: 'acc-1',
        type: 'DEPOSIT',
        amount: 10,
        targetAccountId: 'acc-2',
      },
    ],
    [{ accountId: 'acc-1', type: 'DEPOSIT', amount: 0 }],
    [{ accountId: 'acc-1', type: 'DEPOSIT', amount: -5 }],
    [{ accountId: 'acc-1', type: 'DEPOSIT', amount: 10.005 }],
    [{ accountId: 'acc-1', type: 'PIX', amount: 10 }],
    [
      {
        accountId: 'acc-1',
        type: 'DEPOSIT',
        amount: 10,
        description: 'x'.repeat(201),
      },
    ],
  ])('refuses invalid arguments %j', async (args) => {
    const { proposals, propose } = makeSut();

    const result = await propose(args);

    expect(result.ok).toBe(false);
    expect(proposals.all()).toEqual([]);
  });

  it('ignores a userId sent by the model', async () => {
    const { proposals, propose } = makeSut();

    await propose({
      accountId: 'acc-9',
      type: 'DEPOSIT',
      amount: 10,
      userId: 'user-2',
    });

    expect(proposals.all()).toEqual([]);
  });
});
