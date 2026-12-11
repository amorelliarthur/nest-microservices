import { z } from 'zod';

// Limite de tamanho: a pergunta vai para o modelo, e cada caractere custa tokens
export const askAssistantSchema = z.object({
  question: z.string().trim().min(3).max(500),
  // Sem conversationId, a pergunta começa uma conversa nova
  conversationId: z.uuid().optional(),
});

export type AskAssistantInput = z.infer<typeof askAssistantSchema>;
