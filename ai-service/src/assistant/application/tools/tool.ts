import type { z } from 'zod';
import type { Caller } from '../../../shared/auth/caller';
import type { TransactionProposal } from '../../domain/transaction-proposal';
import type { SourceCollector } from '../citations';

export interface ToolContext {
  // Always the authenticated user of the request, never something the model sent
  caller: Caller;
  // Fontes que podem ser citadas na resposta desta pergunta
  sources?: SourceCollector;
  // Propostas criadas nesta pergunta, devolvidas ao cliente para aprovação
  proposals?: TransactionProposal[];
}

export interface Tool {
  name: string;
  description: string;
  schema: z.ZodType;
  execute(args: unknown, context: ToolContext): Promise<unknown>;
}

interface ToolSpec<T> {
  name: string;
  description: string;
  schema: z.ZodType<T>;
  execute(args: T, context: ToolContext): Promise<unknown>;
}

// Os argumentos SEMPRE passam pelo schema antes do execute: nenhuma tool roda sem validação
export const defineTool = <T>(spec: ToolSpec<T>): Tool => ({
  name: spec.name,
  description: spec.description,
  schema: spec.schema,
  execute: (args, context) => spec.execute(spec.schema.parse(args), context),
});
