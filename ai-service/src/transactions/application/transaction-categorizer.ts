import { Inject, Injectable } from '@nestjs/common';
import type { TransactionCategory } from '../domain/transaction-category';
import { TooManyNewDescriptionsError } from '../domain/too-many-new-descriptions.error';
import { TRANSACTION_CATEGORY_REPOSITORY } from '../domain/transaction-category-repository.port';
import type { TransactionCategoryRepository } from '../domain/transaction-category-repository.port';
import {
  ClassifyTransactionsBatchUseCase,
  MAX_DESCRIPTION_LENGTH,
} from './classify-transactions-batch.use-case';

// Limita o tamanho de cada pedido ao modelo (resposta longa demais tende a vir incompleta)
export const CLASSIFICATION_BATCH_SIZE = 50;

// Limite de custo e de tempo por chamada: no máximo 100 descrições novas
export const MAX_NEW_BATCHES_PER_CALL = 2;

// NFC junta acentos escritos de formas diferentes; caixa e espaços não mudam a categoria.
// O corte deixa a chave igual ao que o modelo vê e pequena o bastante para o índice do banco
export const normalizeDescription = (description: string): string =>
  description
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .slice(0, MAX_DESCRIPTION_LENGTH)
    .trimEnd();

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
    const allowed = CLASSIFICATION_BATCH_SIZE * MAX_NEW_BATCHES_PER_CALL;

    // Em sequência, gravando cada lote assim que ele dá certo: uma falha depois não desperdiça os anteriores
    const toClassify = missingKeys.slice(0, allowed);
    for (let i = 0; i < toClassify.length; i += CLASSIFICATION_BATCH_SIZE) {
      const batchKeys = toClassify.slice(i, i + CLASSIFICATION_BATCH_SIZE);
      const classified = await this.classifyBatch.execute(
        batchKeys.map((key) => representativeByKey.get(key)!),
      );
      // Usa o que ficou gravado: outra requisição pode ter guardado uma categoria antes desta
      const stored = await this.repository.saveIfAbsent(
        userId,
        new Map(
          batchKeys.map((key) => [
            key,
            classified.get(representativeByKey.get(key)!)!,
          ]),
        ),
      );
      for (const [key, category] of stored) {
        categoryByKey.set(key, category);
      }
    }

    if (missingKeys.length > allowed) {
      throw new TooManyNewDescriptionsError(missingKeys.length - allowed);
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
