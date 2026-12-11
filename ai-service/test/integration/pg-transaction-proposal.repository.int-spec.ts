import { Pool } from 'pg';
import type { ProposalDraft } from '../../src/assistant/domain/transaction-proposal';
import { PgTransactionProposalRepository } from '../../src/assistant/infra/pg-transaction-proposal.repository';

// global-setup already checked that the connected database ends with _test
const url = process.env.TEST_DATABASE_URL;

const transfer: ProposalDraft = {
  accountId: 'acc-1',
  type: 'TRANSFER',
  amountCents: 30050,
  description: 'Reserva mensal',
  targetAccountId: 'acc-2',
};

describe('PgTransactionProposalRepository (integration)', () => {
  const pool = new Pool({ connectionString: url });
  const repository = new PgTransactionProposalRepository(pool);

  beforeEach(async () => {
    await pool.query('TRUNCATE transaction_proposals');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a pending proposal that expires after the given time', async () => {
    const proposal = await repository.create('user-1', transfer, 600);

    expect(proposal).toEqual({
      id: expect.any(String) as unknown,
      ...transfer,
      status: 'PENDING',
      transactionId: null,
      expiresAt: expect.any(Date) as unknown,
    });
    const secondsLeft = (proposal.expiresAt.getTime() - Date.now()) / 1000;
    expect(secondsLeft).toBeGreaterThan(590);
    expect(secondsLeft).toBeLessThanOrEqual(600);
  });

  it('stores a proposal without description or target account', async () => {
    const proposal = await repository.create(
      'user-1',
      {
        accountId: 'acc-1',
        type: 'DEPOSIT',
        amountCents: 100,
        description: null,
        targetAccountId: null,
      },
      600,
    );

    expect(proposal).toMatchObject({
      description: null,
      targetAccountId: null,
    });
  });

  it('claims a pending proposal only once', async () => {
    const { id } = await repository.create('user-1', transfer, 600);

    const results = await Promise.all([
      repository.claim('user-1', id),
      repository.claim('user-1', id),
      repository.claim('user-1', id),
    ]);

    const claimed = results.filter((result) => result !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ id, ...transfer, status: 'EXECUTING' });
  });

  it('does not claim a proposal of another user', async () => {
    const { id } = await repository.create('user-1', transfer, 600);

    await expect(repository.claim('user-2', id)).resolves.toBeNull();
    await expect(repository.find('user-2', id)).resolves.toBeNull();
    await expect(repository.find('user-1', id)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('does not claim an expired proposal', async () => {
    const { id } = await repository.create('user-1', transfer, -1);

    await expect(repository.claim('user-1', id)).resolves.toBeNull();
    await expect(repository.find('user-1', id)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('returns null for an unknown or malformed id', async () => {
    await expect(
      repository.claim('user-1', '00000000-0000-4000-8000-000000000000'),
    ).resolves.toBeNull();
    await expect(repository.claim('user-1', 'not-a-uuid')).resolves.toBeNull();
    await expect(repository.find('user-1', 'not-a-uuid')).resolves.toBeNull();
    await expect(repository.reject('user-1', 'not-a-uuid')).resolves.toBe(
      false,
    );
  });

  it('records the result of a claimed proposal', async () => {
    const executed = await repository.create('user-1', transfer, 600);
    const failed = await repository.create('user-1', transfer, 600);
    await repository.claim('user-1', executed.id);
    await repository.claim('user-1', failed.id);

    await repository.markExecuted(executed.id, 'tx-1');
    await repository.markFailed(failed.id);

    await expect(repository.find('user-1', executed.id)).resolves.toMatchObject(
      { status: 'EXECUTED', transactionId: 'tx-1' },
    );
    await expect(repository.find('user-1', failed.id)).resolves.toMatchObject({
      status: 'FAILED',
      transactionId: null,
    });
  });

  it('rejects only a pending proposal of the same user, and then it cannot be claimed', async () => {
    const { id } = await repository.create('user-1', transfer, 600);

    await expect(repository.reject('user-2', id)).resolves.toBe(false);
    await expect(repository.reject('user-1', id)).resolves.toBe(true);
    await expect(repository.reject('user-1', id)).resolves.toBe(false);
    await expect(repository.claim('user-1', id)).resolves.toBeNull();
    await expect(repository.find('user-1', id)).resolves.toMatchObject({
      status: 'REJECTED',
    });
  });

  it('refuses a transfer without target account and a non-positive amount', async () => {
    await expect(
      repository.create('user-1', { ...transfer, targetAccountId: null }, 600),
    ).rejects.toThrow();
    await expect(
      repository.create('user-1', { ...transfer, amountCents: 0 }, 600),
    ).rejects.toThrow();
  });
});
