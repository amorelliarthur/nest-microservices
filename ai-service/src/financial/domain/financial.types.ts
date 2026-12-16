export type FinancialTransactionType = 'DEPOSIT' | 'WITHDRAWAL' | 'TRANSFER';

export interface FinancialAccount {
  id: string;
  type: 'CHECKING' | 'SAVINGS';
  balance: number;
}

export interface FinancialTransaction {
  id: string;
  accountId: string;
  type: FinancialTransactionType;
  amount: number;
  description: string | null;
  // Set on both sides of a transfer: a DEPOSIT with it is a received transfer
  targetAccountId: string | null;
  createdAt: Date;
}

export interface NewFinancialTransaction {
  accountId: string;
  type: FinancialTransactionType;
  amount: number;
  description?: string;
  targetAccountId?: string;
}

// O financial grava a transação como PENDING e a processa depois, numa fila
export interface CreatedFinancialTransaction {
  transactionId: string;
  status: 'PENDING';
}
