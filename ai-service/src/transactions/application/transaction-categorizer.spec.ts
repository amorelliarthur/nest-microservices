import { StructuredOutputService } from '../../llm/application/structured-output.service';
import { FakeLlmProvider } from '../../llm/testing/fake-llm.provider';
import type { TransactionCategory } from '../domain/transaction-category';
import { FakeTransactionCategoryRepository } from '../testing/fake-transaction-category.repository';
import { ClassifyTransactionsBatchUseCase } from './classify-transactions-batch.use-case';
import {
  CLASSIFICATION_BATCH_SIZE,
  TransactionCategorizer,
} from './transaction-categorizer';

const makeSut = (
  replies: string[] = [],
  stored: Record<string, TransactionCategory> = {},
) => {
  const llm = new FakeLlmProvider(replies);
  const repository = new FakeTransactionCategoryRepository(stored);
  const categorizer = new TransactionCategorizer(
    new ClassifyTransactionsBatchUseCase(new StructuredOutputService(llm)),
    repository,
  );
  return { llm, repository, categorizer };
};

const reply = (items: { id: number; category: string }[]) =>
  JSON.stringify({ items });

const sentDescriptions = (llm: FakeLlmProvider, request = 0) =>
  (
    JSON.parse(llm.requests[request].messages[0].content) as {
      description: string;
    }[]
  ).map((item) => item.description);

describe('TransactionCategorizer', () => {
  it('uses stored categories without calling the model', async () => {
    const { llm, categorizer } = makeSut([], { academia: 'saude' });

    const result = await categorizer.categorize(['Academia']);

    expect(result).toEqual(new Map([['Academia', 'saude']]));
    expect(llm.requests).toHaveLength(0);
  });

  it('matches descriptions that differ only in case, accents form and spacing', async () => {
    const { llm, categorizer } = makeSut([], {
      'padaria são joão': 'alimentacao',
    });

    const result = await categorizer.categorize([
      '  Padaria   SÃO João ',
      'padaria são joão',
    ]);

    expect(llm.requests).toHaveLength(0);
    expect([...result.values()]).toEqual(['alimentacao', 'alimentacao']);
  });

  it('classifies only the descriptions that are not stored, once per normalized description', async () => {
    const { llm, categorizer } = makeSut(
      [reply([{ id: 1, category: 'lazer' }])],
      { academia: 'saude' },
    );

    const result = await categorizer.categorize([
      'Academia',
      'Cinema',
      'CINEMA ',
    ]);

    expect(sentDescriptions(llm)).toEqual(['Cinema']);
    expect(result).toEqual(
      new Map([
        ['Academia', 'saude'],
        ['Cinema', 'lazer'],
        ['CINEMA ', 'lazer'],
      ]),
    );
  });

  it('stores new classifications under the normalized description', async () => {
    const { repository, categorizer } = makeSut([
      reply([{ id: 1, category: 'transporte' }]),
    ]);

    await categorizer.categorize(['  Uber   Aeroporto']);

    expect(repository.stored).toEqual(
      new Map([['uber aeroporto', 'transporte']]),
    );
  });

  it('puts blank descriptions in "outros" without calling the model', async () => {
    const { llm, repository, categorizer } = makeSut();

    const result = await categorizer.categorize(['', '   ']);

    expect(result).toEqual(
      new Map([
        ['', 'outros'],
        ['   ', 'outros'],
      ]),
    );
    expect(llm.requests).toHaveLength(0);
    expect(repository.stored.size).toBe(0);
  });

  it('sends at most CLASSIFICATION_BATCH_SIZE descriptions per call to the model', async () => {
    const descriptions = Array.from(
      { length: CLASSIFICATION_BATCH_SIZE + 1 },
      (_, i) => `Loja ${i}`,
    );
    const allLazer = (count: number) =>
      reply(
        Array.from({ length: count }, (_, i) => ({
          id: i + 1,
          category: 'lazer',
        })),
      );
    const { llm, categorizer } = makeSut([
      allLazer(CLASSIFICATION_BATCH_SIZE),
      allLazer(1),
    ]);

    const result = await categorizer.categorize(descriptions);

    expect(llm.requests).toHaveLength(2);
    expect(sentDescriptions(llm, 1)).toEqual([
      `Loja ${CLASSIFICATION_BATCH_SIZE}`,
    ]);
    expect(result.size).toBe(CLASSIFICATION_BATCH_SIZE + 1);
  });

  it('stores nothing when the classification fails', async () => {
    const { repository, categorizer } = makeSut(['not json', 'not json']);

    await expect(categorizer.categorize(['Cinema'])).rejects.toThrow();
    expect(repository.stored.size).toBe(0);
  });
});
