import type { TransactionCategory } from './transaction-category';

// Categorias já atribuídas, por usuário e pela descrição normalizada.
// Por usuário: a classificação de um usuário nunca afeta a de outro
export interface TransactionCategoryRepository {
  findByKeys(
    userId: string,
    keys: string[],
  ): Promise<Map<string, TransactionCategory>>;
  // A primeira categoria gravada vence: uma chave existente nunca é sobrescrita
  saveIfAbsent(
    userId: string,
    categories: Map<string, TransactionCategory>,
  ): Promise<void>;
}

export const TRANSACTION_CATEGORY_REPOSITORY = Symbol(
  'TRANSACTION_CATEGORY_REPOSITORY',
);
