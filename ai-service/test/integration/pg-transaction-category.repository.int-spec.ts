import { Pool } from 'pg';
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
      new Map([
        ['academia', 'saude'],
        ['uber', 'transporte'],
      ]),
    );

    const found = await repository.findByKeys(['academia', 'cinema']);

    expect(found).toEqual(new Map([['academia', 'saude']]));
  });

  it('keeps the first category when the same key is saved again', async () => {
    await repository.saveIfAbsent(new Map([['academia', 'saude']]));
    await repository.saveIfAbsent(new Map([['academia', 'lazer']]));

    const found = await repository.findByKeys(['academia']);

    expect(found.get('academia')).toBe('saude');
  });

  it('does nothing for empty inputs', async () => {
    await repository.saveIfAbsent(new Map());

    expect(await repository.findByKeys([])).toEqual(new Map());
  });

  it('stores keys with quotes and symbols as plain values', async () => {
    const key = "pão d'açúcar'); drop table transaction_categories; --";

    await repository.saveIfAbsent(new Map([[key, 'alimentacao']]));

    expect(await repository.findByKeys([key])).toEqual(
      new Map([[key, 'alimentacao']]),
    );
  });

  it('rejects a category outside the allowed list', async () => {
    await expect(
      repository.saveIfAbsent(new Map([['tesouro', 'investimentos' as never]])),
    ).rejects.toThrow();
  });
});
