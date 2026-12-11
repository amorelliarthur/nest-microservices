import type { Pool } from 'pg';
import { ConversationNotFoundError } from '../domain/conversation-not-found.error';
import type {
  ConversationRepository,
  ConversationTurn,
} from '../domain/conversation-repository.port';

// Um id que não é uuid nunca existe: responder null evita o erro de sintaxe do PostgreSQL
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PgConversationRepository implements ConversationRepository {
  constructor(private readonly pool: Pool) {}

  async start(userId: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      'INSERT INTO conversations (user_id) VALUES ($1) RETURNING id',
      [userId],
    );
    return rows[0].id;
  }

  async recentTurns(
    userId: string,
    conversationId: string,
    limit: number,
  ): Promise<ConversationTurn[] | null> {
    if (!UUID.test(conversationId)) return null;

    const owner = await this.pool.query(
      'SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2',
      [conversationId, userId],
    );
    if (owner.rowCount === 0) return null;

    // As mais recentes, devolvidas da mais antiga para a mais nova
    const { rows } = await this.pool.query<ConversationTurn>(
      `SELECT question, answer FROM (
         SELECT id, question, answer FROM conversation_turns
         WHERE conversation_id = $1
         ORDER BY id DESC
         LIMIT $2
       ) recent
       ORDER BY id`,
      [conversationId, limit],
    );
    return rows;
  }

  // O INSERT só acontece se a conversa for do usuário: a checagem e a gravação são uma consulta só
  async addTurn(
    userId: string,
    conversationId: string,
    turn: ConversationTurn,
  ): Promise<void> {
    if (!UUID.test(conversationId)) throw new ConversationNotFoundError();

    const { rowCount } = await this.pool.query(
      `INSERT INTO conversation_turns (conversation_id, question, answer)
       SELECT id, $3, $4 FROM conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId, turn.question, turn.answer],
    );
    if (rowCount === 0) throw new ConversationNotFoundError();
  }
}
