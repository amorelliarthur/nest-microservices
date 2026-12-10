import { Pool } from 'pg';
import { randomBytes } from 'node:crypto';
import { StructuredOutputService } from '../../src/llm/application/structured-output.service';
import { FakeLlmProvider } from '../../src/llm/testing/fake-llm.provider';
import { ClassifyTransactionsBatchUseCase } from '../../src/transactions/application/classify-transactions-batch.use-case';
import { TransactionCategorizer } from '../../src/transactions/application/transaction-categorizer';
import { PgTransactionCategoryRepository } from '../../src/transactions/infra/pg-transaction-category.repository';

// global-setup already checked that the connected database ends with _test
const url = process.env.TEST_DATABASE_URL;

describe('PgTransactionCategoryRepository (integration)', () => {
  const pool = new Pool({ connectionString: url });
  const repository = new PgTransactionCategoryRepository(pool);

  beforeEach(async () => {
    await pool.query('TRUNCATE transaction_categories');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('returns only the stored keys among the requested ones', async () => {
    await repository.saveIfAbsent(
      'user-1',
      new Map([
        ['academia', 'saude'],
        ['uber', 'transporte'],
      ]),
    );

    const found = await repository.findByKeys('user-1', ['academia', 'cinema']);

    expect(found).toEqual(new Map([['academia', 'saude']]));
  });

  it('keeps the categories of each user apart', async () => {
    await repository.saveIfAbsent('user-1', new Map([['academia', 'saude']]));
    await repository.saveIfAbsent('user-2', new Map([['academia', 'lazer']]));

    expect(await repository.findByKeys('user-1', ['academia'])).toEqual(
      new Map([['academia', 'saude']]),
    );
    expect(await repository.findByKeys('user-2', ['academia'])).toEqual(
      new Map([['academia', 'lazer']]),
    );
  });

  it('keeps the first category when the same user saves the same key again', async () => {
    await repository.saveIfAbsent('user-1', new Map([['academia', 'saude']]));
    await repository.saveIfAbsent('user-1', new Map([['academia', 'lazer']]));

    const found = await repository.findByKeys('user-1', ['academia']);

    expect(found.get('academia')).toBe('saude');
  });

  it('returns the categories that ended up stored, keeping the existing one on conflict', async () => {
    await repository.saveIfAbsent('user-1', new Map([['academia', 'saude']]));

    const stored = await repository.saveIfAbsent(
      'user-1',
      new Map([
        ['academia', 'lazer'],
        ['cinema', 'lazer'],
      ]),
    );

    expect(stored).toEqual(
      new Map([
        ['academia', 'saude'],
        ['cinema', 'lazer'],
      ]),
    );
  });

  it('saves overlapping keys from simultaneous requests without deadlocking', async () => {
    const keys = Array.from({ length: 500 }, (_, i) => `loja ${i}`);
    const categories = (ordered: string[]) =>
      new Map(ordered.map((key) => [key, 'lazer' as const]));

    for (let round = 0; round < 5; round++) {
      await pool.query('TRUNCATE transaction_categories');
      // Mesmas chaves em ordens opostas: sem ordem estável, cada INSERT trava o que o outro precisa
      const results = await Promise.all([
        repository.saveIfAbsent('user-1', categories(keys)),
        repository.saveIfAbsent('user-1', categories([...keys].reverse())),
      ]);

      expect(results.map((stored) => stored.size)).toEqual([500, 500]);
    }
  });

  it('does nothing for empty inputs', async () => {
    expect(await repository.saveIfAbsent('user-1', new Map())).toEqual(
      new Map(),
    );
    expect(await repository.findByKeys('user-1', [])).toEqual(new Map());
  });

  it('stores keys with quotes and symbols as plain values', async () => {
    const key = "pão d'açúcar'); drop table transaction_categories; --";

    await repository.saveIfAbsent('user-1', new Map([[key, 'alimentacao']]));

    expect(await repository.findByKeys('user-1', [key])).toEqual(
      new Map([[key, 'alimentacao']]),
    );
  });

  it('categorizes and stores a very long description (the key must fit in the index)', async () => {
    // 10 KB pouco compressíveis: inteira, a chave passaria do limite do índice btree
    const description = randomBytes(5_000).toString('hex');
    const categorizer = new TransactionCategorizer(
      new ClassifyTransactionsBatchUseCase(
        new StructuredOutputService(
          new FakeLlmProvider(['{"items":[{"id":1,"category":"outros"}]}']),
        ),
      ),
      repository,
    );

    const result = await categorizer.categorize('user-1', [description]);

    expect(result.get(description)).toBe('outros');
    const { rows } = await pool.query<{ length: number }>(
      'SELECT length(description_key) AS length FROM transaction_categories',
    );
    expect(rows).toEqual([{ length: 200 }]);
  });

  it('rejects a category outside the allowed list', async () => {
    await expect(
      repository.saveIfAbsent(
        'user-1',
        new Map([['tesouro', 'investimentos' as never]]),
      ),
    ).rejects.toThrow();
  });
});
