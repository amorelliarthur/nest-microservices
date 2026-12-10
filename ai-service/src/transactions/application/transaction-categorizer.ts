import { Inject, Injectable } from '@nestjs/common';
import type { TransactionCategory } from '../domain/transaction-category';
import { TRANSACTION_CATEGORY_REPOSITORY } from '../domain/transaction-category-repository.port';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';
import { ClassifyTransactionsBatchUseCase } from './classify-transactions-batch.use-case';

// Limita o tamanho de cada pedido ao modelo (resposta longa demais tende a vir incompleta)
export const CLASSIFICATION_BATCH_SIZE = 50;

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

  // Devolve a categoria de cada descrição; só as que este usuário nunca teve classificadas vão ao modelo.
  // O userId vem da requisição autenticada, nunca do modelo
  async categorize(
    userId: string,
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
    const categoryByKey = await this.repository.findByKeys(userId, keys);

    const missingKeys = keys.filter((key) => !categoryByKey.has(key));
    if (missingKeys.length > 0) {
      const newCategories = new Map<string, TransactionCategory>();
      // Em sequência: todos os lotes precisam dar certo antes de gravar qualquer um
      for (let i = 0; i < missingKeys.length; i += CLASSIFICATION_BATCH_SIZE) {
        const batchKeys = missingKeys.slice(i, i + CLASSIFICATION_BATCH_SIZE);
        const classified = await this.classifyBatch.execute(
          batchKeys.map((key) => representativeByKey.get(key)!),
        );
        for (const key of batchKeys) {
          newCategories.set(
            key,
            classified.get(representativeByKey.get(key)!)!,
          );
        }
      }
      // Usa o que ficou gravado: outra requisição pode ter guardado uma categoria antes desta
      const stored = await this.repository.saveIfAbsent(userId, newCategories);
      for (const [key, category] of stored) {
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
