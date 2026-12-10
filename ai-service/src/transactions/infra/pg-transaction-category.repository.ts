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

  // Uma única consulta. No conflito, o UPDATE regrava a categoria existente (sem mudá-la)
  // só para o RETURNING devolver a linha: com DO NOTHING, as chaves já gravadas não voltariam.
  // O ORDER BY trava as linhas sempre na mesma ordem: sem ele, duas gravações simultâneas
  // com chaves em comum em ordens diferentes podem entrar em deadlock
  async saveIfAbsent(
    userId: string,
    categories: Map<string, TransactionCategory>,
  ): Promise<Map<string, TransactionCategory>> {
    if (categories.size === 0) return new Map();

    const { rows } = await this.pool.query<CategoryRow>(
      `INSERT INTO transaction_categories (user_id, description_key, category)
       SELECT $1, t.description_key, t.category
       FROM unnest($2::text[], $3::text[]) AS t(description_key, category)
       ORDER BY t.description_key
       ON CONFLICT (user_id, description_key)
         DO UPDATE SET category = transaction_categories.category
       RETURNING description_key, category`,
      [userId, [...categories.keys()], [...categories.values()]],
    );
    return new Map(rows.map((row) => [row.description_key, row.category]));
  }
}
