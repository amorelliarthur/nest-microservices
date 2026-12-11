export interface ConversationTurn {
  question: string;
  answer: string;
}

// Conversas do assistente, sempre filtradas pelo usuário autenticado
export interface ConversationRepository {
  start(userId: string): Promise<string>;
  // null quando a conversa não existe ou é de outro usuário: as duas respostas são iguais
  recentTurns(
    userId: string,
    conversationId: string,
    limit: number,
  ): Promise<ConversationTurn[] | null>;
  addTurn(
    userId: string,
    conversationId: string,
    turn: ConversationTurn,
  ): Promise<void>;
}

export const CONVERSATION_REPOSITORY = Symbol('CONVERSATION_REPOSITORY');
