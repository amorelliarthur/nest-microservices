import type { Pool } from 'pg';
import type { TransactionCategory } from '../domain/transaction-category';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';

interface CategoryRow {
  description_key: string;
  category: TransactionCategory;
}

export class PgTransactionCategoryRepository implements TransactionCategoryRepository {
  constructor(private readonly pool: Pool) {}

  async findByKeys(keys: string[]): Promise<Map<string, TransactionCategory>> {
    if (keys.length === 0) return new Map();

    const { rows } = await this.pool.query<CategoryRow>(
      `SELECT description_key, category FROM transaction_categories
       WHERE description_key = ANY($1::text[])`,
      [keys],
    );
    return new Map(rows.map((row) => [row.description_key, row.category]));
  }

  // Uma única consulta; DO NOTHING mantém a categoria já gravada, inclusive entre requisições simultâneas
  async saveIfAbsent(
    categories: Map<string, TransactionCategory>,
  ): Promise<void> {
    if (categories.size === 0) return;

    await this.pool.query(
      `INSERT INTO transaction_categories (description_key, category)
       SELECT * FROM unnest($1::text[], $2::text[])
       ON CONFLICT (description_key) DO NOTHING`,
      [[...categories.keys()], [...categories.values()]],
    );
  }
}
