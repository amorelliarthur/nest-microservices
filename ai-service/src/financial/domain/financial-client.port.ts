import type { Caller } from '../../shared/auth/caller';
import type {
  CreatedFinancialTransaction,
  FinancialAccount,
  FinancialTransaction,
  NewFinancialTransaction,
} from './financial.types';

export interface FinancialClient {
  listAccounts(caller: Caller): Promise<FinancialAccount[]>;
  listTransactions(
    caller: Caller,
    accountId: string,
  ): Promise<FinancialTransaction[]>;
  createTransaction(
    caller: Caller,
    transaction: NewFinancialTransaction,
  ): Promise<CreatedFinancialTransaction>;
}

export const FINANCIAL_CLIENT = Symbol('FINANCIAL_CLIENT');
