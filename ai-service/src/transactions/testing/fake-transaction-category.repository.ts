import type { TransactionCategory } from '../domain/transaction-category';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';

// Repositório em memória com as mesmas regras do adapter:
// categorias separadas por usuário e a primeira categoria gravada vence
export class FakeTransactionCategoryRepository implements TransactionCategoryRepository {
  private readonly byUser = new Map<string, Map<string, TransactionCategory>>();

  constructor(
    initial: Record<string, Record<string, TransactionCategory>> = {},
  ) {
    for (const [userId, categories] of Object.entries(initial)) {
      this.byUser.set(userId, new Map(Object.entries(categories)));
    }
  }

  storedFor(userId: string): Map<string, TransactionCategory> {
    return new Map(this.byUser.get(userId));
  }

  findByKeys(
    userId: string,
    keys: string[],
  ): Promise<Map<string, TransactionCategory>> {
    const stored = this.storedFor(userId);
    const found = new Map<string, TransactionCategory>();
    for (const key of keys) {
      const category = stored.get(key);
      if (category) found.set(key, category);
    }
    return Promise.resolve(found);
  }

  saveIfAbsent(
    userId: string,
    categories: Map<string, TransactionCategory>,
  ): Promise<Map<string, TransactionCategory>> {
    const stored =
      this.byUser.get(userId) ?? new Map<string, TransactionCategory>();
    for (const [key, category] of categories) {
      if (!stored.has(key)) stored.set(key, category);
    }
    this.byUser.set(userId, stored);
    return Promise.resolve(
      new Map([...categories.keys()].map((key) => [key, stored.get(key)!])),
    );
  }
}
