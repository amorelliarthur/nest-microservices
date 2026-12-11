import type {
  ProposalDraft,
  TransactionProposal,
} from './transaction-proposal';

// Propostas de transação, sempre filtradas pelo usuário autenticado.
// Prazos usam o relógio do PostgreSQL, o mesmo que grava a proposta
export interface TransactionProposalRepository {
  create(
    userId: string,
    draft: ProposalDraft,
    ttlSeconds: number,
  ): Promise<TransactionProposal>;
  // null quando não existe ou é de outro usuário
  find(userId: string, id: string): Promise<TransactionProposal | null>;
  // Passa de PENDING para EXECUTING de forma atômica, só se ainda estiver no prazo:
  // de duas aprovações simultâneas, só uma recebe a proposta
  claim(userId: string, id: string): Promise<TransactionProposal | null>;
  markExecuted(id: string, transactionId: string): Promise<void>;
  markFailed(id: string): Promise<void>;
  // true se a proposta estava PENDING e foi recusada
  reject(userId: string, id: string): Promise<boolean>;
}

export const TRANSACTION_PROPOSAL_REPOSITORY = Symbol(
  'TRANSACTION_PROPOSAL_REPOSITORY',
);
