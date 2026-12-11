import { randomUUID } from 'node:crypto';
import type {
  ProposalDraft,
  TransactionProposal,
} from '../domain/transaction-proposal';
import type { TransactionProposalRepository } from '../domain/transaction-proposal-repository.port';

// Repositório em memória com as mesmas regras do adapter: dono, prazo e uso único
export class FakeTransactionProposalRepository implements TransactionProposalRepository {
  private readonly proposals = new Map<
    string,
    { userId: string; proposal: TransactionProposal }
  >();

  constructor(private readonly now: () => Date = () => new Date()) {}

  all(): TransactionProposal[] {
    return [...this.proposals.values()].map(({ proposal }) => ({
      ...proposal,
    }));
  }

  create(
    userId: string,
    draft: ProposalDraft,
    ttlSeconds: number,
  ): Promise<TransactionProposal> {
    const proposal: TransactionProposal = {
      id: randomUUID(),
      ...draft,
      status: 'PENDING',
      transactionId: null,
      expiresAt: new Date(this.now().getTime() + ttlSeconds * 1000),
    };
    this.proposals.set(proposal.id, { userId, proposal });
    return Promise.resolve({ ...proposal });
  }

  find(userId: string, id: string): Promise<TransactionProposal | null> {
    const entry = this.proposals.get(id);
    return Promise.resolve(
      entry && entry.userId === userId ? { ...entry.proposal } : null,
    );
  }

  claim(userId: string, id: string): Promise<TransactionProposal | null> {
    const entry = this.proposals.get(id);
    if (
      !entry ||
      entry.userId !== userId ||
      entry.proposal.status !== 'PENDING' ||
      entry.proposal.expiresAt <= this.now()
    ) {
      return Promise.resolve(null);
    }
    entry.proposal.status = 'EXECUTING';
    return Promise.resolve({ ...entry.proposal });
  }

  markExecuted(id: string, transactionId: string): Promise<void> {
    const entry = this.proposals.get(id);
    if (entry?.proposal.status === 'EXECUTING') {
      entry.proposal.status = 'EXECUTED';
      entry.proposal.transactionId = transactionId;
    }
    return Promise.resolve();
  }

  markFailed(id: string): Promise<void> {
    const entry = this.proposals.get(id);
    if (entry?.proposal.status === 'EXECUTING') {
      entry.proposal.status = 'FAILED';
    }
    return Promise.resolve();
  }

  reject(userId: string, id: string): Promise<boolean> {
    const entry = this.proposals.get(id);
    if (
      !entry ||
      entry.userId !== userId ||
      entry.proposal.status !== 'PENDING'
    ) {
      return Promise.resolve(false);
    }
    entry.proposal.status = 'REJECTED';
    return Promise.resolve(true);
  }
}
