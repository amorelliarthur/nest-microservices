import type { TransactionCategory } from './transaction-category';

// Categorias já atribuídas, indexadas pela descrição normalizada
export interface TransactionCategoryRepository {
  findByKeys(keys: string[]): Promise<Map<string, TransactionCategory>>;
  // A primeira categoria gravada vence: uma chave existente nunca é sobrescrita
  saveIfAbsent(categories: Map<string, TransactionCategory>): Promise<void>;
}

export const TRANSACTION_CATEGORY_REPOSITORY = Symbol(
  'TRANSACTION_CATEGORY_REPOSITORY',
);
