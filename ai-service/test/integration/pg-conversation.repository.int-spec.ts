import { Pool } from 'pg';
import { PgConversationRepository } from '../../src/assistant/infra/pg-conversation.repository';

// global-setup already checked that the connected database ends with _test
const url = process.env.TEST_DATABASE_URL;

describe('PgConversationRepository (integration)', () => {
  const pool = new Pool({ connectionString: url });
  const repository = new PgConversationRepository(pool);

  beforeEach(async () => {
    await pool.query('TRUNCATE conversations CASCADE');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('starts a conversation and returns its turns in order', async () => {
    const id = await repository.start('user-1');
    await repository.addTurn('user-1', id, {
      question: 'Quais são minhas contas?',
      answer: 'Você tem uma conta corrente.',
    });
    await repository.addTurn('user-1', id, {
      question: 'E o saldo dela?',
      answer: 'R$ 10,00.',
    });

    await expect(repository.recentTurns('user-1', id, 10)).resolves.toEqual([
      {
        question: 'Quais são minhas contas?',
        answer: 'Você tem uma conta corrente.',
      },
      { question: 'E o saldo dela?', answer: 'R$ 10,00.' },
    ]);
  });

  it('returns only the most recent turns, oldest first', async () => {
    const id = await repository.start('user-1');
    for (let i = 1; i <= 5; i++) {
      await repository.addTurn('user-1', id, {
        question: `pergunta ${i}`,
        answer: `resposta ${i}`,
      });
    }

    const turns = await repository.recentTurns('user-1', id, 2);

    expect(turns?.map((turn) => turn.question)).toEqual([
      'pergunta 4',
      'pergunta 5',
    ]);
  });

  it('returns an empty list for a conversation without turns', async () => {
    const id = await repository.start('user-1');

    await expect(repository.recentTurns('user-1', id, 10)).resolves.toEqual([]);
  });

  it('returns null for a conversation of another user', async () => {
    const id = await repository.start('user-1');

    await expect(repository.recentTurns('user-2', id, 10)).resolves.toBeNull();
  });

  it('returns null for an unknown or malformed id', async () => {
    await expect(
      repository.recentTurns(
        'user-1',
        '00000000-0000-4000-8000-000000000000',
        10,
      ),
    ).resolves.toBeNull();
    await expect(
      repository.recentTurns('user-1', 'not-a-uuid', 10),
    ).resolves.toBeNull();
  });

  it('does not add a turn to a conversation of another user', async () => {
    const id = await repository.start('user-1');

    await expect(
      repository.addTurn('user-2', id, { question: 'oi', answer: 'olá' }),
    ).rejects.toThrow('Conversation not found');
    await expect(repository.recentTurns('user-1', id, 10)).resolves.toEqual([]);
  });

  it('stores text with quotes and symbols as plain values', async () => {
    const id = await repository.start('user-1');
    const question = "'); DROP TABLE conversations; --";

    await repository.addTurn('user-1', id, { question, answer: 'ok' });

    await expect(repository.recentTurns('user-1', id, 10)).resolves.toEqual([
      { question, answer: 'ok' },
    ]);
  });
});
