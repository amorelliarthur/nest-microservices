import { z } from 'zod';
import type { FinancialDataService } from '../../../financial/application/financial-data.service';
import type { TransactionProposalRepository } from '../../domain/transaction-proposal-repository.port';
import { safely } from './financial-tools';
import type { ToolRetry } from './financial-tools';
import { defineTool } from './tool';
import type { Tool } from './tool';
import { ToolError } from './tool.error';
import { localDateTime } from '../../../shared/zoned-date';

// Prazo para o usuário aprovar: depois disso, a proposta não pode mais ser executada
export const PROPOSAL_TTL_SECONDS = 600;

// Valor em reais com no máximo 2 casas: convertido para centavos sem arredondar nada
const amountField = z
  .number()
  .positive()
  .refine((amount) => Number.isInteger(Math.round(amount * 100 * 1e6) / 1e6), {
    message: 'Amount must have at most 2 decimal places',
  })
  .describe('Amount in BRL, with at most 2 decimal places');

const proposeSchema = z
  .object({
    accountId: z
      .string()
      .min(1)
      .describe('Source account id returned by list_accounts'),
    type: z
      .enum(['DEPOSIT', 'WITHDRAWAL', 'TRANSFER'])
      .describe(
        'DEPOSIT = money in; WITHDRAWAL = money out; TRANSFER = between two accounts of the user',
      ),
    amount: amountField,
    description: z.string().trim().min(1).max(200).optional(),
    targetAccountId: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Only for TRANSFER: another account of the current user, returned by list_accounts',
      ),
  })
  .refine(
    (args) =>
      (args.type === 'TRANSFER') === (args.targetAccountId !== undefined),
    {
      message:
        'targetAccountId is required for TRANSFER and not allowed otherwise',
    },
  );

export const createProposalTools = (
  financialData: FinancialDataService,
  proposals: TransactionProposalRepository,
  retry: ToolRetry,
  // The model reads dates in the local time of the users
  timeZone: string,
): Tool[] => [
  defineTool({
    name: 'propose_transaction',
    description:
      'Proposes a deposit, withdrawal or transfer for the current user to approve. ' +
      'It does NOT execute anything: the transaction only happens if the user approves the proposal outside the chat. ' +
      'Transfers are only allowed between two accounts of the current user.',
    schema: proposeSchema,
    execute: async (args, { caller, proposals: collected }) => {
      // Contas conferidas contra as do usuário: o modelo não consegue preparar
      // um envio para terceiros, nem mesmo por um prompt injection
      await safely(async () => {
        await financialData.getAccount(caller, args.accountId);
        if (args.targetAccountId !== undefined) {
          await financialData.getAccount(caller, args.targetAccountId);
        }
      }, retry);
      if (args.targetAccountId === args.accountId) {
        throw new ToolError('Source and target accounts must be different');
      }

      const proposal = await proposals.create(
        caller.userId,
        {
          accountId: args.accountId,
          type: args.type,
          amountCents: Math.round(args.amount * 100),
          description: args.description ?? null,
          targetAccountId: args.targetAccountId ?? null,
        },
        PROPOSAL_TTL_SECONDS,
      );
      collected?.push(proposal);

      return {
        proposalId: proposal.id,
        status: 'AWAITING_USER_APPROVAL',
        executed: false,
        type: proposal.type,
        amount: proposal.amountCents / 100,
        accountId: proposal.accountId,
        targetAccountId: proposal.targetAccountId,
        description: proposal.description,
        expiresAt: localDateTime(proposal.expiresAt, timeZone),
      };
    },
  }),
];
