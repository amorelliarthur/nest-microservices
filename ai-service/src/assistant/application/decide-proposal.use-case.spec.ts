import { Logger } from '@nestjs/common';
import { FinancialDataService } from '../../financial/application/financial-data.service';
import { FinancialServiceError } from '../../financial/domain/financial-service.error';
import { FakeFinancialClient } from '../../financial/testing/fake-financial.client';
import { ProposalExecutionError } from '../domain/proposal-execution.error';
import { ProposalNotFoundError } from '../domain/proposal-not-found.error';
import { ProposalUnavailableError } from '../domain/proposal-unavailable.error';
import type { ProposalDraft } from '../domain/transaction-proposal';
import { FakeTransactionProposalRepository } from '../testing/fake-transaction-proposal.repository';
import { DecideProposalUseCase } from './decide-proposal.use-case';

const caller = { userId: 'user-1', internalToken: 'internal-token-1' };

const transfer: ProposalDraft = {
  accountId: 'acc-1',
  type: 'TRANSFER',
  amountCents: 30050,
  description: 'Reserva mensal',
  targetAccountId: 'acc-2',
};

const makeSut = () => {
  let now = new Date('2026-10-20T12:00:00Z');
  const financial = new FakeFinancialClient({
    'user-1': [
      { id: 'acc-1', type: 'CHECKING', balance: 1000 },
      { id: 'acc-2', type: 'SAVINGS', balance: 0 },
    ],
    'user-2': [{ id: 'acc-9', type: 'CHECKING', balance: 0 }],
  });
  const proposals = new FakeTransactionProposalRepository(() => now);
  const useCase = new DecideProposalUseCase(
    new FinancialDataService(financial),
    proposals,
  );
  const advance = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };
  return { financial, proposals, useCase, advance };
};

describe('DecideProposalUseCase', () => {
  describe('confirm', () => {
    it('executes exactly the stored proposal on behalf of the caller', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);

      await expect(useCase.confirm(id, caller)).resolves.toEqual({
        proposalId: id,
        status: 'EXECUTED',
        transactionId: 'tx-1',
      });

      expect(financial.createdTransactions).toEqual([
        {
          accountId: 'acc-1',
          type: 'TRANSFER',
          amount: 300.5,
          description: 'Reserva mensal',
          targetAccountId: 'acc-2',
        },
      ]);
      expect(financial.callers.at(-1)).toEqual(caller);
      expect(await proposals.find('user-1', id)).toMatchObject({
        status: 'EXECUTED',
        transactionId: 'tx-1',
      });
    });

    it('omits description and target account when the proposal has none', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create(
        'user-1',
        {
          accountId: 'acc-1',
          type: 'DEPOSIT',
          amountCents: 1000,
          description: null,
          targetAccountId: null,
        },
        600,
      );

      await useCase.confirm(id, caller);

      expect(financial.createdTransactions).toEqual([
        { accountId: 'acc-1', type: 'DEPOSIT', amount: 10 },
      ]);
    });

    it('executes a proposal only once', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);

      await useCase.confirm(id, caller);

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalUnavailableError,
      );
      expect(financial.createdTransactions).toHaveLength(1);
    });

    it('hides a proposal of another user', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-2', transfer, 600);

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalNotFoundError,
      );
      expect(financial.createdTransactions).toEqual([]);
    });

    it('does not execute an expired proposal', async () => {
      const { financial, proposals, useCase, advance } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);
      advance(601);

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalUnavailableError,
      );
      expect(financial.createdTransactions).toEqual([]);
    });

    it('does not execute a rejected proposal', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);
      await useCase.reject(id, caller);

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalUnavailableError,
      );
      expect(financial.createdTransactions).toEqual([]);
    });

    it('does not execute when an account is no longer among the accounts of the user', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create(
        'user-1',
        { ...transfer, targetAccountId: 'acc-9' },
        600,
      );

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalUnavailableError,
      );
      expect(financial.createdTransactions).toEqual([]);
      expect(await proposals.find('user-1', id)).toMatchObject({
        status: 'PENDING',
      });
    });

    it('marks the proposal as failed and logs the cause when the financial service fails', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const { financial, proposals, useCase } = makeSut();
      financial.createError = new FinancialServiceError('HTTP 503');
      const { id } = await proposals.create('user-1', transfer, 600);

      await expect(useCase.confirm(id, caller)).rejects.toThrow(
        ProposalExecutionError,
      );

      expect(await proposals.find('user-1', id)).toMatchObject({
        status: 'FAILED',
      });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('HTTP 503'),
        expect.any(String),
      );
      error.mockRestore();
    });
  });

  describe('reject', () => {
    it('rejects a pending proposal without executing anything', async () => {
      const { financial, proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);

      await expect(useCase.reject(id, caller)).resolves.toEqual({
        proposalId: id,
        status: 'REJECTED',
      });
      expect(financial.createdTransactions).toEqual([]);
    });

    it('hides a proposal of another user', async () => {
      const { proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-2', transfer, 600);

      await expect(useCase.reject(id, caller)).rejects.toThrow(
        ProposalNotFoundError,
      );
      expect(await proposals.find('user-2', id)).toMatchObject({
        status: 'PENDING',
      });
    });

    it('does not reject a proposal that was already executed', async () => {
      const { proposals, useCase } = makeSut();
      const { id } = await proposals.create('user-1', transfer, 600);
      await useCase.confirm(id, caller);

      await expect(useCase.reject(id, caller)).rejects.toThrow(
        ProposalUnavailableError,
      );
    });
  });
});
