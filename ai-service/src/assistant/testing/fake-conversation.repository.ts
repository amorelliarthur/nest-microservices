import { randomUUID } from 'node:crypto';
import { ConversationNotFoundError } from '../domain/conversation-not-found.error';
import type {
  ConversationRepository,
  ConversationTurn,
} from '../domain/conversation-repository.port';

// Repositório em memória com as mesmas regras do adapter: cada conversa só é visível ao dono
export class FakeConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<
    string,
    { userId: string; turns: ConversationTurn[] }
  >();

  turnsOf(conversationId: string): ConversationTurn[] {
    return [...(this.conversations.get(conversationId)?.turns ?? [])];
  }

  start(userId: string): Promise<string> {
    const id = randomUUID();
    this.conversations.set(id, { userId, turns: [] });
    return Promise.resolve(id);
  }

  recentTurns(
    userId: string,
    conversationId: string,
    limit: number,
  ): Promise<ConversationTurn[] | null> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation || conversation.userId !== userId) {
      return Promise.resolve(null);
    }
    return Promise.resolve(conversation.turns.slice(-limit));
  }

  addTurn(
    userId: string,
    conversationId: string,
    turn: ConversationTurn,
  ): Promise<void> {
    const conversation = this.conversations.get(conversationId);
    if (!conversation || conversation.userId !== userId) {
      return Promise.reject(new ConversationNotFoundError());
    }
    conversation.turns.push(turn);
    return Promise.resolve();
  }
}
