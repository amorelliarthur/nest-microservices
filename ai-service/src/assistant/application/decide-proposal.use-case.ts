import { Inject, Injectable, Logger } from '@nestjs/common';
import { FinancialDataService } from '../../financial/application/financial-data.service';
import { AccountNotFoundError } from '../../financial/domain/account-not-found.error';
import { FinancialServiceError } from '../../financial/domain/financial-service.error';
import type { NewFinancialTransaction } from '../../financial/domain/financial.types';
import type { Caller } from '../../shared/auth/caller';
import { ProposalExecutionError } from '../domain/proposal-execution.error';
import { ProposalNotFoundError } from '../domain/proposal-not-found.error';
import { ProposalUnavailableError } from '../domain/proposal-unavailable.error';
import type { TransactionProposal } from '../domain/transaction-proposal';
import { TRANSACTION_PROPOSAL_REPOSITORY } from '../domain/transaction-proposal-repository.port';
import type { TransactionProposalRepository } from '../domain/transaction-proposal-repository.port';

export interface ConfirmedProposal {
  proposalId: string;
  status: 'EXECUTED';
  // A transação nasce PENDING no financial: o resultado sai em GET /financial/transactions/:id
  transactionId: string;
}

export interface RejectedProposal {
  proposalId: string;
  status: 'REJECTED';
}

// Envia exatamente o que foi gravado na proposta: nada vem do modelo nem do cliente nesta etapa
const toNewTransaction = (
  proposal: TransactionProposal,
): NewFinancialTransaction => ({
  accountId: proposal.accountId,
  type: proposal.type,
  amount: proposal.amountCents / 100,
  ...(proposal.description !== null
    ? { description: proposal.description }
    : {}),
  ...(proposal.targetAccountId !== null
    ? { targetAccountId: proposal.targetAccountId }
    : {}),
});

// Human-in-the-loop: só o usuário, por esta rota, executa o que o assistente propôs
@Injectable()
export class DecideProposalUseCase {
  private readonly logger = new Logger(DecideProposalUseCase.name);

  constructor(
    private readonly financialData: FinancialDataService,
    @Inject(TRANSACTION_PROPOSAL_REPOSITORY)
    private readonly proposals: TransactionProposalRepository,
  ) {}

  async confirm(id: string, caller: Caller): Promise<ConfirmedProposal> {
    const proposal = await this.proposals.find(caller.userId, id);
    if (!proposal) throw new ProposalNotFoundError();
    if (proposal.status !== 'PENDING') {
      throw new ProposalUnavailableError(proposal.status);
    }

    // Confere de novo as contas antes de executar: uma conta desativada depois da proposta não recebe nada
    await this.assertAccountsOfCaller(proposal, caller);

    // Uso único e prazo garantidos pelo banco, num UPDATE atômico
    const claimed = await this.proposals.claim(caller.userId, id);
    if (!claimed) throw new ProposalUnavailableError('expired or already used');

    try {
      const created = await this.financialData.createTransaction(
        caller,
        toNewTransaction(claimed),
      );
      await this.proposals.markExecuted(id, created.transactionId);
      return {
        proposalId: id,
        status: 'EXECUTED',
        transactionId: created.transactionId,
      };
    } catch (error) {
      if (!(error instanceof FinancialServiceError)) throw error;
      // Sem nova tentativa: a transação pode ter sido criada mesmo com a falha
      await this.proposals.markFailed(id);
      this.logger.error(
        `Proposal ${id} could not be executed: ${error.message}`,
        error.stack,
      );
      throw new ProposalExecutionError(id);
    }
  }

  async reject(id: string, caller: Caller): Promise<RejectedProposal> {
    if (await this.proposals.reject(caller.userId, id)) {
      return { proposalId: id, status: 'REJECTED' };
    }
    const proposal = await this.proposals.find(caller.userId, id);
    if (!proposal) throw new ProposalNotFoundError();
    throw new ProposalUnavailableError(proposal.status);
  }

  private async assertAccountsOfCaller(
    proposal: TransactionProposal,
    caller: Caller,
  ): Promise<void> {
    try {
      await this.financialData.getAccount(caller, proposal.accountId);
      if (proposal.targetAccountId !== null) {
        await this.financialData.getAccount(caller, proposal.targetAccountId);
      }
    } catch (error) {
      if (error instanceof AccountNotFoundError) {
        throw new ProposalUnavailableError('account not available');
      }
      throw error;
    }
  }
}
