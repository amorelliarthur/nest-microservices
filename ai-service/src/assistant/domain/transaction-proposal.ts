import type { FinancialTransactionType } from '../../financial/domain/financial.types';

// Transação que o assistente propõe e que só é executada se o usuário aprovar
export interface ProposalDraft {
  accountId: string;
  type: FinancialTransactionType;
  // Em centavos (inteiro): sem erros de ponto flutuante entre a proposta e a execução
  amountCents: number;
  description: string | null;
  // Só em transferências, e sempre uma conta do próprio usuário
  targetAccountId: string | null;
}

export type ProposalStatus =
  'PENDING' | 'EXECUTING' | 'EXECUTED' | 'REJECTED' | 'FAILED';

export interface TransactionProposal extends ProposalDraft {
  id: string;
  status: ProposalStatus;
  transactionId: string | null;
  expiresAt: Date;
}
