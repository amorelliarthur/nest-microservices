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

  it('rejects a category outside the allowed list', async () => {
    await expect(
      repository.saveIfAbsent(
        'user-1',
        new Map([['tesouro', 'investimentos' as never]]),
      ),
    ).rejects.toThrow();
  });
});
