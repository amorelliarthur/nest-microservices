import type { TransactionCategory } from '../domain/transaction-category';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';

// Repositório em memória com a mesma regra do adapter: a primeira categoria gravada vence
export class FakeTransactionCategoryRepository implements TransactionCategoryRepository {
  readonly stored: Map<string, TransactionCategory>;

  constructor(initial: Record<string, TransactionCategory> = {}) {
    this.stored = new Map(Object.entries(initial));
  }

  findByKeys(keys: string[]): Promise<Map<string, TransactionCategory>> {
    const found = new Map<string, TransactionCategory>();
    for (const key of keys) {
      const category = this.stored.get(key);
      if (category) found.set(key, category);
    }
    return Promise.resolve(found);
  }

  saveIfAbsent(categories: Map<string, TransactionCategory>): Promise<void> {
    for (const [key, category] of categories) {
      if (!this.stored.has(key)) this.stored.set(key, category);
    }
    return Promise.resolve();
  }
}
