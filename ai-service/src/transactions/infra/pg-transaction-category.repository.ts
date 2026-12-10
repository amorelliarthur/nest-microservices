import type { Pool } from 'pg';
import type { TransactionCategory } from '../domain/transaction-category';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';

interface CategoryRow {
  description_key: string;
  category: TransactionCategory;
}

export class PgTransactionCategoryRepository implements TransactionCategoryRepository {
  constructor(private readonly pool: Pool) {}

  async findByKeys(
    userId: string,
    keys: string[],
  ): Promise<Map<string, TransactionCategory>> {
    if (keys.length === 0) return new Map();

    const { rows } = await this.pool.query<CategoryRow>(
      `SELECT description_key, category FROM transaction_categories
       WHERE user_id = $1 AND description_key = ANY($2::text[])`,
      [userId, keys],
    );
    return new Map(rows.map((row) => [row.description_key, row.category]));
  }

  // Uma única consulta; DO NOTHING mantém a categoria já gravada, inclusive entre requisições simultâneas
  async saveIfAbsent(
    userId: string,
    categories: Map<string, TransactionCategory>,
  ): Promise<void> {
    if (categories.size === 0) return;

    await this.pool.query(
      `INSERT INTO transaction_categories (user_id, description_key, category)
       SELECT $1, * FROM unnest($2::text[], $3::text[])
       ON CONFLICT (user_id, description_key) DO NOTHING`,
      [userId, [...categories.keys()], [...categories.values()]],
    );
  }
}
