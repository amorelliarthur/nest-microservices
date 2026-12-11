// Mesma resposta para conversa inexistente e conversa de outro usuário
export class ConversationNotFoundError extends Error {
  constructor() {
    super('Conversation not found');
    this.name = 'ConversationNotFoundError';
  }
}
