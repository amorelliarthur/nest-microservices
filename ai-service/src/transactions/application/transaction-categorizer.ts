import { Inject, Injectable } from '@nestjs/common';
import type { TransactionCategory } from '../domain/transaction-category';
import { TRANSACTION_CATEGORY_REPOSITORY } from '../domain/transaction-category-repository.port';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';
import { ClassifyTransactionsBatchUseCase } from './classify-transactions-batch.use-case';

// NFC junta acentos escritos de formas diferentes; caixa e espaços não mudam a categoria
export const normalizeDescription = (description: string): string =>
  description.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

@Injectable()
export class TransactionCategorizer {
  constructor(
    private readonly classifyBatch: ClassifyTransactionsBatchUseCase,
    @Inject(TRANSACTION_CATEGORY_REPOSITORY)
    private readonly repository: TransactionCategoryRepository,
  ) {}

  // Devolve a categoria de cada descrição; só as que nunca foram classificadas vão ao modelo
  async categorize(
    descriptions: string[],
  ): Promise<Map<string, TransactionCategory>> {
    // Uma descrição original representa cada chave normalizada
    const representativeByKey = new Map<string, string>();
    for (const description of descriptions) {
      const key = normalizeDescription(description);
      if (key !== '' && !representativeByKey.has(key)) {
        representativeByKey.set(key, description);
      }
    }

    const keys = [...representativeByKey.keys()];
    const categoryByKey = await this.repository.findByKeys(keys);

    const missingKeys = keys.filter((key) => !categoryByKey.has(key));
    if (missingKeys.length > 0) {
      const classified = await this.classifyBatch.execute(
        missingKeys.map((key) => representativeByKey.get(key)!),
      );
      const newCategories = new Map(
        missingKeys.map((key) => [
          key,
          classified.get(representativeByKey.get(key)!)!,
        ]),
      );
      await this.repository.saveIfAbsent(newCategories);
      for (const [key, category] of newCategories) {
        categoryByKey.set(key, category);
      }
    }

    // Sem descrição não há o que classificar
    return new Map(
      descriptions.map((description) => [
        description,
        categoryByKey.get(normalizeDescription(description)) ?? 'outros',
      ]),
    );
  }
}
