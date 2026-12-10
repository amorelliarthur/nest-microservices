import { StructuredOutputService } from '../../llm/application/structured-output.service';
import { FakeLlmProvider } from '../../llm/testing/fake-llm.provider';
import type { TransactionCategory } from '../domain/transaction-category';
import { TooManyNewDescriptionsError } from '../domain/too-many-new-descriptions.error';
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
  const repository = new FakeTransactionCategoryRepository({
    [USER]: stored,
  });
  const categorizer = new TransactionCategorizer(
    new ClassifyTransactionsBatchUseCase(new StructuredOutputService(llm)),
    repository,
  );
  return { llm, repository, categorizer };
};

const USER = 'user-1';

const reply = (items: { id: number; category: string }[]) =>
  JSON.stringify({ items });

const allLazer = (count: number) =>
  reply(
    Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      category: 'lazer',
    })),
  );

const sentDescriptions = (llm: FakeLlmProvider, request = 0) =>
  (
    JSON.parse(llm.requests[request].messages[0].content) as {
      description: string;
    }[]
  ).map((item) => item.description);

describe('TransactionCategorizer', () => {
  it('uses stored categories without calling the model', async () => {
    const { llm, categorizer } = makeSut([], { academia: 'saude' });

    const result = await categorizer.categorize(USER, ['Academia']);

    expect(result).toEqual(new Map([['Academia', 'saude']]));
    expect(llm.requests).toHaveLength(0);
  });

  it('does not reuse the categories stored for another user', async () => {
    const { llm, repository, categorizer } = makeSut(
      [reply([{ id: 1, category: 'lazer' }])],
      { academia: 'saude' },
    );

    const result = await categorizer.categorize('user-2', ['Academia']);

    expect(llm.requests).toHaveLength(1);
    expect(result.get('Academia')).toBe('lazer');
    expect(repository.storedFor('user-2').get('academia')).toBe('lazer');
    expect(repository.storedFor(USER).get('academia')).toBe('saude');
  });

  it('answers with the category another request stored first, not with its own classification', async () => {
    const { categorizer, repository } = makeSut([
      reply([{ id: 1, category: 'lazer' }]),
    ]);
    // Outra requisição grava a categoria entre a leitura e a gravação desta
    const findByKeys = repository.findByKeys.bind(repository);
    jest
      .spyOn(repository, 'findByKeys')
      .mockImplementationOnce(async (userId, keys) => {
        const found = await findByKeys(userId, keys);
        await repository.saveIfAbsent(userId, new Map([['cinema', 'saude']]));
        return found;
      });

    const result = await categorizer.categorize(USER, ['Cinema']);

    expect(result.get('Cinema')).toBe('saude');
  });

  it('keys descriptions by their first 200 characters, the part the model sees', async () => {
    const prefix = 'x'.repeat(200);
    const { llm, repository, categorizer } = makeSut([
      reply([{ id: 1, category: 'outros' }]),
    ]);

    const result = await categorizer.categorize(USER, [
      `${prefix} fim A`,
      `${prefix} fim B`,
    ]);

    expect(sentDescriptions(llm)).toHaveLength(1);
    expect([...repository.storedFor(USER).keys()]).toEqual([prefix]);
    expect(result.get(`${prefix} fim B`)).toBe('outros');
  });

  it('matches descriptions that differ only in case, accents form and spacing', async () => {
    const { llm, categorizer } = makeSut([], {
      'padaria são joão': 'alimentacao',
    });

    const result = await categorizer.categorize(USER, [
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

    const result = await categorizer.categorize(USER, [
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

    await categorizer.categorize(USER, ['  Uber   Aeroporto']);

    expect(repository.storedFor(USER)).toEqual(
      new Map([['uber aeroporto', 'transporte']]),
    );
  });

  it('puts blank descriptions in "outros" without calling the model', async () => {
    const { llm, repository, categorizer } = makeSut();

    const result = await categorizer.categorize(USER, ['', '   ']);

    expect(result).toEqual(
      new Map([
        ['', 'outros'],
        ['   ', 'outros'],
      ]),
    );
    expect(llm.requests).toHaveLength(0);
    expect(repository.storedFor(USER).size).toBe(0);
  });

  it('sends at most CLASSIFICATION_BATCH_SIZE descriptions per call to the model', async () => {
    const descriptions = Array.from(
      { length: CLASSIFICATION_BATCH_SIZE + 1 },
      (_, i) => `Loja ${i}`,
    );
    const { llm, categorizer } = makeSut([
      allLazer(CLASSIFICATION_BATCH_SIZE),
      allLazer(1),
    ]);

    const result = await categorizer.categorize(USER, descriptions);

    expect(llm.requests).toHaveLength(2);
    expect(sentDescriptions(llm, 1)).toEqual([
      `Loja ${CLASSIFICATION_BATCH_SIZE}`,
    ]);
    expect(result.size).toBe(CLASSIFICATION_BATCH_SIZE + 1);
  });

  it('stores each batch as soon as it is classified, so a later failure keeps the earlier ones', async () => {
    const descriptions = Array.from({ length: 51 }, (_, i) => `Loja ${i}`);
    const { repository, categorizer } = makeSut([
      allLazer(50),
      'not json',
      'not json',
    ]);

    await expect(categorizer.categorize(USER, descriptions)).rejects.toThrow();

    expect(repository.storedFor(USER).size).toBe(50);
  });

  it('classifies at most 2 new batches per call, stores them and reports how many descriptions are left', async () => {
    const descriptions = Array.from({ length: 101 }, (_, i) => `Loja ${i}`);
    const { llm, repository, categorizer } = makeSut([
      allLazer(50),
      allLazer(50),
      allLazer(1),
    ]);

    const error = await categorizer
      .categorize(USER, descriptions)
      .catch((e: unknown) => e as TooManyNewDescriptionsError);

    expect(error).toBeInstanceOf(TooManyNewDescriptionsError);
    expect(error.remaining).toBe(1);
    expect(llm.requests).toHaveLength(2);
    expect(repository.storedFor(USER).size).toBe(100);

    // A próxima chamada continua de onde parou
    const result = await categorizer.categorize(USER, descriptions);
    expect(llm.requests).toHaveLength(3);
    expect(result.size).toBe(101);
  });

  it('stores nothing when the classification fails', async () => {
    const { repository, categorizer } = makeSut(['not json', 'not json']);

    await expect(categorizer.categorize(USER, ['Cinema'])).rejects.toThrow();
    expect(repository.storedFor(USER).size).toBe(0);
  });
});
